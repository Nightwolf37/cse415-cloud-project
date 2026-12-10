import { LogLevel, type Configuration } from "@azure/msal-browser";

export const ENTRA_TENANT_ID =
  import.meta.env.VITE_ENTRA_TENANT_ID || "708fd725-93c6-4bc6-ad90-362a82d926fa";

export const ENTRA_SPA_CLIENT_ID =
  import.meta.env.VITE_ENTRA_SPA_CLIENT_ID || "4f1fa9e9-ea2b-4cac-9d97-25031fc56e65";

export const ENTRA_API_CLIENT_ID =
  import.meta.env.VITE_ENTRA_API_CLIENT_ID || "198dd5c5-a54d-47f9-8ce0-00b55d35f977";

export const API_SCOPES = [`api://${ENTRA_API_CLIENT_ID}/access_as_user`];

export const msalConfig: Configuration = {
  auth: {
    clientId: ENTRA_SPA_CLIENT_ID,
    authority: `https://login.microsoftonline.com/${ENTRA_TENANT_ID}`,
    redirectUri: window.location.origin,
    postLogoutRedirectUri: window.location.origin,
  },
  cache: {
    cacheLocation: "sessionStorage",
    storeAuthStateInCookie: false,
  },
  system: {
    loggerOptions: {
      logLevel: LogLevel.Warning,
      loggerCallback: (level, message, containsPii) => {
        if (containsPii) return;
        if (level === LogLevel.Error) console.error(message);
      },
    },
  },
};

export const loginRequest = {
  scopes: ["openid", "profile", "email", ...API_SCOPES],
};
