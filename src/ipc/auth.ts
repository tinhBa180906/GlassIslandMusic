import type {
  AuthConnectProviderRequest,
  ProviderAccount,
  ProviderKind,
  UnifiedPlaylist,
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
