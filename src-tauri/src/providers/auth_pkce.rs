//! RFC 7636 OAuth 2.0 PKCE (`S256`), CSRF `state` validation, and ephemeral `127.0.0.1`
//! loopback callback server (`FR-C06`, `NFR-04`).

use std::fmt;
use std::time::Duration;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;
use url::Url;

use crate::core::{CoreError, RedactedSecret};

pub const DEFAULT_SPOTIFY_AUTHORIZE_URL: &str = "https://accounts.spotify.com/authorize";
pub const DEFAULT_SPOTIFY_LOOPBACK_PORT: u16 = 43821;
pub const DEFAULT_OAUTH_TIMEOUT: Duration = Duration::from_secs(120);
pub const SPOTIFY_OAUTH_SCOPES: &str = "user-read-private user-read-email playlist-read-private playlist-read-collaborative user-library-read streaming";

const MAX_CALLBACK_REQUEST_BYTES: usize = 8 * 1024;

/// Generated RFC 7636 PKCE verifier, S256 challenge, and CSRF state token.
#[derive(Debug, Clone)]
pub struct PkceChallenge {
    pub code_verifier: RedactedSecret,
    pub code_challenge: String,
    pub csrf_state: String,
}

/// Computes the RFC 7636 `S256` code challenge (`BASE64URL-NO-PAD(SHA256(verifier))`).
pub fn compute_s256_challenge(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(digest)
}

/// Generates a cryptographically secure 64-character PKCE verifier, its S256 challenge,
/// and a 32-byte random CSRF state token using the OS CSPRNG.
pub fn generate_pkce_challenge() -> PkceChallenge {
    let mut verifier_bytes = [0u8; 48];
    OsRng.fill_bytes(&mut verifier_bytes);
    let verifier_raw = URL_SAFE_NO_PAD.encode(verifier_bytes);
    let code_challenge = compute_s256_challenge(&verifier_raw);

    let mut state_bytes = [0u8; 32];
    OsRng.fill_bytes(&mut state_bytes);
    let csrf_state = URL_SAFE_NO_PAD.encode(state_bytes);

    PkceChallenge {
        code_verifier: RedactedSecret::new(verifier_raw),
        code_challenge,
        csrf_state,
    }
}

/// Builds a Spotify OAuth 2.0 PKCE authorize URL safely via `url::Url::parse_with_params`.
pub fn build_spotify_authorize_url(
    authorize_endpoint: &str,
    client_id: &str,
    redirect_uri: &str,
    pkce: &PkceChallenge,
) -> Result<String, CoreError> {
    let trimmed_client = client_id.trim();
    if trimmed_client.is_empty() {
        return Err(CoreError::Validation(
            "Spotify Client ID must not be empty".to_owned(),
        ));
    }

    let url = Url::parse_with_params(
        authorize_endpoint,
        &[
            ("response_type", "code"),
            ("client_id", trimmed_client),
            ("redirect_uri", redirect_uri),
            ("code_challenge_method", "S256"),
            ("code_challenge", pkce.code_challenge.as_str()),
            ("state", pkce.csrf_state.as_str()),
            ("scope", SPOTIFY_OAUTH_SCOPES),
        ],
    )
    .map_err(|err| CoreError::Validation(format!("Failed to build authorize URL: {err}")))?;

    Ok(url.into())
}

/// Ephemeral `127.0.0.1` loopback HTTP callback server for OAuth 2.0 PKCE authorization codes.
pub struct OAuthLoopbackServer;

impl OAuthLoopbackServer {
    /// Binds strictly to `127.0.0.1` on `preferred_port` (or an OS-assigned ephemeral port if `None`).
    pub async fn bind_loopback(
        preferred_port: Option<u16>,
    ) -> Result<(TcpListener, String), CoreError> {
        let port = preferred_port.unwrap_or(0);
        let addr = format!("127.0.0.1:{port}");
        let listener = TcpListener::bind(&addr).await.map_err(|err| {
            CoreError::Network(format!("Failed to bind OAuth loopback on {addr}: {err}"))
        })?;
        let local_port = listener
            .local_addr()
            .map_err(|err| CoreError::Network(format!("Failed to read loopback port: {err}")))?
            .port();
        let redirect_uri = format!("http://127.0.0.1:{local_port}/callback");
        Ok((listener, redirect_uri))
    }

    /// Waits for a single `GET /callback?code=...&state=...` request with strict CSRF `state`
    /// verification, timeout enforcement, and `CancellationToken` abort support.
    pub async fn wait_for_callback(
        listener: TcpListener,
        expected_state: &str,
        timeout: Duration,
        cancel: CancellationToken,
    ) -> Result<RedactedSecret, CoreError> {
        let deadline = tokio::time::Instant::now() + timeout;

        loop {
            let accept_res = tokio::select! {
                _ = cancel.cancelled() => {
                    return Err(CoreError::Unauthorized("OAuth sign-in cancelled".to_owned()));
                }
                _ = tokio::time::sleep_until(deadline) => {
                    return Err(CoreError::Network(
                        "OAuth sign-in timed out waiting for browser callback".to_owned(),
                    ));
                }
                res = listener.accept() => res,
            };

            let (mut stream, _peer) = accept_res.map_err(|err| {
                CoreError::Network(format!("OAuth loopback accept failed: {err}"))
            })?;

            let mut buf = vec![0u8; MAX_CALLBACK_REQUEST_BYTES];
            let read_len = tokio::select! {
                _ = cancel.cancelled() => {
                    return Err(CoreError::Unauthorized("OAuth sign-in cancelled".to_owned()));
                }
                _ = tokio::time::sleep_until(deadline) => {
                    return Err(CoreError::Network(
                        "OAuth sign-in timed out reading callback request".to_owned(),
                    ));
                }
                res = stream.read(&mut buf) => {
                    res.map_err(|err| CoreError::Network(format!("OAuth callback read failed: {err}")))?
                }
            };

            if read_len == 0 {
                continue;
            }

            let raw_req = String::from_utf8_lossy(&buf[..read_len]);
            let Some(request_line) = raw_req.lines().next() else {
                write_http_response(&mut stream, 400, "Invalid HTTP request.").await;
                continue;
            };

            let mut parts = request_line.split_whitespace();
            let method = parts.next().unwrap_or_default();
            let target = parts.next().unwrap_or_default();
            if method != "GET" {
                write_http_response(&mut stream, 405, "Method not allowed.").await;
                continue;
            }

            let parsed_url = match Url::parse(&format!("http://127.0.0.1{target}")) {
                Ok(u) => u,
                Err(_) => {
                    write_http_response(&mut stream, 400, "Malformed callback URL.").await;
                    continue;
                }
            };

            // Ignore browser auxiliary requests like /favicon.ico while waiting for /callback
            if parsed_url.path() != "/callback" {
                write_http_response(&mut stream, 404, "Not found.").await;
                continue;
            }

            let mut code: Option<String> = None;
            let mut state: Option<String> = None;
            let mut oauth_error: Option<String> = None;

            for (k, v) in parsed_url.query_pairs() {
                match k.as_ref() {
                    "code" => code = Some(v.into_owned()),
                    "state" => state = Some(v.into_owned()),
                    "error" => oauth_error = Some(v.into_owned()),
                    _ => {}
                }
            }

            if let Some(err_name) = oauth_error {
                write_http_response(
                    &mut stream,
                    400,
                    "Sign-in was cancelled or denied. You can close this tab.",
                )
                .await;
                return Err(CoreError::Unauthorized(format!(
                    "OAuth provider returned error: {err_name}"
                )));
            }

            if state.as_deref() != Some(expected_state) {
                write_http_response(
                    &mut stream,
                    400,
                    "Security verification failed (CSRF state mismatch). Please retry from GlassIsland Music.",
                )
                .await;
                return Err(CoreError::Validation(
                    "OAuth callback CSRF state mismatch".to_owned(),
                ));
            }

            let Some(auth_code) = code.filter(|c| !c.trim().is_empty()) else {
                write_http_response(
                    &mut stream,
                    400,
                    "Missing authorization code. Please retry from GlassIsland Music.",
                )
                .await;
                return Err(CoreError::Validation(
                    "OAuth callback missing authorization code".to_owned(),
                ));
            };

            write_http_response(
                &mut stream,
                200,
                "GlassIsland Music connected — you can close this tab.",
            )
            .await;

            return Ok(RedactedSecret::new(auth_code));
        }
    }
}

async fn write_http_response(stream: &mut tokio::net::TcpStream, status_code: u16, message: &str) {
    let reason = match status_code {
        200 => "OK",
        400 => "Bad Request",
        404 => "Not Found",
        405 => "Method Not Allowed",
        _ => "Error",
    };
    let body = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><title>GlassIsland Music</title></head>\
         <body style=\"font-family:system-ui,-apple-system,sans-serif;background:#0f121c;color:#f8fafc;\
         display:flex;align-items:center;justify-content:center;height:100vh;margin:0;\">\
         <div style=\"text-align:center;padding:24px 32px;border-radius:16px;background:rgba(255,255,255,0.08);\">\
         <h2 style=\"margin:0 0 8px 0;\">GlassIsland Music</h2>\
         <p style=\"margin:0;opacity:0.9;\">{message}</p></div></body></html>"
    );
    let response = format!(
        "HTTP/1.1 {status_code} {reason}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes()).await;
    let _ = stream.flush().await;
    let _ = stream.shutdown().await;
}

/// OAuth token payload serialized strictly inside `SecretVault` (`DpapiVault` in production).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredOAuthTokens {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_at_epoch_secs: i64,
    pub token_type: String,
    pub scope: Option<String>,
}

impl fmt::Debug for StoredOAuthTokens {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("StoredOAuthTokens")
            .field("access_token", &"[REDACTED]")
            .field("refresh_token", &"[REDACTED]")
            .field("expires_at_epoch_secs", &self.expires_at_epoch_secs)
            .field("token_type", &self.token_type)
            .field("scope", &self.scope)
            .finish()
    }
}

impl StoredOAuthTokens {
    /// Returns `true` when the access token expires within 60 seconds.
    pub fn is_expiring_soon(&self, now_epoch_secs: i64) -> bool {
        now_epoch_secs + 60 >= self.expires_at_epoch_secs
    }

    pub fn to_redacted_json(&self) -> Result<RedactedSecret, CoreError> {
        let json = serde_json::to_string(self).map_err(|err| {
            CoreError::Internal(format!("Failed to serialize OAuth tokens: {err}"))
        })?;
        Ok(RedactedSecret::new(json))
    }

    pub fn from_redacted_json(secret: &RedactedSecret) -> Result<Self, CoreError> {
        serde_json::from_str(secret.expose()).map_err(|err| {
            CoreError::SecurityVault(format!("Failed to deserialize stored OAuth tokens: {err}"))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc7636_appendix_b_pkce_s256_vector_and_random_generation() {
        // RFC 7636 Appendix B official test vector
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        let expected_challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
        assert_eq!(compute_s256_challenge(verifier), expected_challenge);

        let pkce = generate_pkce_challenge();
        assert_eq!(pkce.code_verifier.expose().len(), 64);
        assert_eq!(
            compute_s256_challenge(pkce.code_verifier.expose()),
            pkce.code_challenge
        );
        assert!(!pkce.csrf_state.is_empty());
        assert_eq!(format!("{:?}", pkce.code_verifier), "[REDACTED]");

        let url = build_spotify_authorize_url(
            DEFAULT_SPOTIFY_AUTHORIZE_URL,
            "my_client_id",
            "http://127.0.0.1:43821/callback",
            &pkce,
        )
        .expect("build spotify authorize url");
        assert!(url.contains("code_challenge_method=S256"));
        assert!(url.contains("client_id=my_client_id"));
        assert!(url.contains(&format!("state={}", pkce.csrf_state)));
    }

    #[tokio::test]
    async fn loopback_server_rejects_csrf_mismatch_and_accepts_valid_callback() {
        // Case 1: CSRF mismatch rejected cleanly
        let (listener1, redirect1) = OAuthLoopbackServer::bind_loopback(None)
            .await
            .expect("bind loopback 1");
        let cancel1 = CancellationToken::new();
        let wait_task1 = tokio::spawn(OAuthLoopbackServer::wait_for_callback(
            listener1,
            "expected_state_abc",
            Duration::from_secs(5),
            cancel1,
        ));

        let client = reqwest::Client::new();
        let bad_resp = client
            .get(format!("{redirect1}?code=secret_code&state=wrong_state"))
            .send()
            .await
            .expect("send bad callback");
        assert_eq!(bad_resp.status(), reqwest::StatusCode::BAD_REQUEST);
        let res1 = wait_task1.await.expect("join wait 1");
        assert!(matches!(res1, Err(CoreError::Validation(_))));

        // Case 2: Valid callback returns RedactedSecret code
        let (listener2, redirect2) = OAuthLoopbackServer::bind_loopback(None)
            .await
            .expect("bind loopback 2");
        let cancel2 = CancellationToken::new();
        let wait_task2 = tokio::spawn(OAuthLoopbackServer::wait_for_callback(
            listener2,
            "expected_state_xyz",
            Duration::from_secs(5),
            cancel2,
        ));

        let ok_resp = client
            .get(format!(
                "{redirect2}?code=auth_code_999&state=expected_state_xyz"
            ))
            .send()
            .await
            .expect("send valid callback");
        assert_eq!(ok_resp.status(), reqwest::StatusCode::OK);
        let code = wait_task2
            .await
            .expect("join wait 2")
            .expect("valid auth code");
        assert_eq!(code.expose(), "auth_code_999");
        assert_eq!(format!("{code:?}"), "[REDACTED]");
    }
}
