import type {
  AuthConnectProviderRequest,
  PlaybackSnapshot,
  ProviderAccount,
  ProviderKind,
  UnifiedPlaylist,
  UnifiedTrack,
} from "../types";
import { invokeCommand } from "./client";

export async function connectProvider(
  request: AuthConnectProviderRequest,
): Promise<ProviderAccount> {
  return invokeCommand<
    ProviderAccount,
    {
      provider: ProviderKind;
      custom_client_id?: string;
      session_cookie?: string;
      profile_url?: string;
      oauth_token?: string;
      display_name?: string;
    }
  >("auth_connect_provider", {
    provider: request.provider,
    custom_client_id: request.custom_client_id,
    session_cookie: request.session_cookie,
    profile_url: request.profile_url,
    oauth_token: request.oauth_token,
    display_name: request.display_name,
  });
}

export async function loginYtmWindow(): Promise<ProviderAccount> {
  return invokeCommand<ProviderAccount>("auth_login_ytm_window");
}

export async function disconnectProvider(options: {
  accountId?: string;
  provider?: ProviderKind;
}): Promise<void> {
  return invokeCommand<
    void,
    {
      account_id?: string;
      provider?: ProviderKind;
    }
  >("auth_disconnect", {
    account_id: options.accountId,
    provider: options.provider,
  });
}

export async function listConnectedAccounts(): Promise<ProviderAccount[]> {
  return invokeCommand<ProviderAccount[]>("auth_list_accounts");
}

export async function getLibraryPlaylists(options?: {
  includeTracks?: boolean;
  provider?: ProviderKind;
}): Promise<UnifiedPlaylist[]> {
  return invokeCommand<
    UnifiedPlaylist[],
    {
      include_tracks?: boolean;
      provider?: ProviderKind;
    }
  >("library_get_playlists", {
    include_tracks: options?.includeTracks,
    provider: options?.provider,
  });
}

export async function syncLibraryPlaylists(
  provider?: ProviderKind,
): Promise<number> {
  return invokeCommand<number, { provider?: ProviderKind }>(
    "library_sync_playlists",
    {
      provider,
    },
  );
}

export async function getPlaylistTracks(
  playlistId: string,
): Promise<UnifiedTrack[]> {
  return invokeCommand<UnifiedTrack[], { playlist_id: string }>(
    "library_get_playlist_tracks",
    {
      playlist_id: playlistId,
    },
  );
}

export async function playPlaylist(
  playlistId: string,
  startTrackId?: string,
): Promise<PlaybackSnapshot> {
  return invokeCommand<
    PlaybackSnapshot,
    { playlist_id: string; start_track_id?: string }
  >("library_play_playlist", {
    playlist_id: playlistId,
    start_track_id: startTrackId,
  });
}
