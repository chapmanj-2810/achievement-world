"""Exchange a Microsoft access token for Xbox Live (XSTS) credentials."""

from datetime import datetime

import httpx
from pydantic import BaseModel

from achievement_hunter.errors import AuthError, XboxAccountError

USER_AUTH_URL = "https://user.auth.xboxlive.com/user/authenticate"
XSTS_URL = "https://xsts.auth.xboxlive.com/xsts/authorize"
RPS_TICKET_PREFIX = "t="  # Live (login.live.com) tokens; Entra/MSAL tokens use "d="


class XboxCredentials(BaseModel):
    user_hash: str
    xsts_token: str
    xuid: str
    expires_at: datetime
    gamertag: str | None = None

    @property
    def authorization_header(self) -> str:
        return f"XBL3.0 x={self.user_hash};{self.xsts_token}"


def authenticate(http: httpx.Client, microsoft_access_token: str) -> XboxCredentials:
    headers = {"x-xbl-contract-version": "1"}

    user_response = http.post(
        USER_AUTH_URL,
        headers=headers,
        json={
            "Properties": {
                "AuthMethod": "RPS",
                "SiteName": "user.auth.xboxlive.com",
                "RpsTicket": f"{RPS_TICKET_PREFIX}{microsoft_access_token}",
            },
            "RelyingParty": "http://auth.xboxlive.com",
            "TokenType": "JWT",
        },
    )
    if user_response.is_error:
        raise AuthError(f"Xbox Live sign-in failed ({user_response.status_code}).")

    xsts_response = http.post(
        XSTS_URL,
        headers=headers,
        json={
            "Properties": {"SandboxId": "RETAIL", "UserTokens": [user_response.json()["Token"]]},
            "RelyingParty": "http://xboxlive.com",
            "TokenType": "JWT",
        },
    )
    if xsts_response.status_code == 401:
        raise XboxAccountError(xsts_response.json().get("XErr"))
    if xsts_response.is_error:
        raise AuthError(f"Xbox Live authorization failed ({xsts_response.status_code}).")

    body = xsts_response.json()
    claims = body["DisplayClaims"]["xui"][0]
    return XboxCredentials(
        user_hash=claims["uhs"],
        xsts_token=body["Token"],
        xuid=claims["xid"],
        expires_at=body["NotAfter"],
        gamertag=claims.get("gtg"),
    )
