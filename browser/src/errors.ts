/** Problems worth telling the user about, with a message written for them. */
export class AppError extends Error {
  override name = "AppError";
}

/** Signing in to Microsoft or Xbox failed. */
export class SignInError extends AppError {
  override name = "SignInError";
}

const XBOX_ACCOUNT_MESSAGES: Record<number, string> = {
  2148916233: "This Microsoft account has no Xbox profile. Sign in at xbox.com once to create one.",
  2148916235: "Xbox Live isn't available in this account's country or region.",
  2148916238: "Child account: it must be added to a Microsoft family group by an adult.",
};

/** Xbox refused the account (no profile, region, child account, ...). */
export class XboxAccountError extends SignInError {
  override name = "XboxAccountError";

  constructor(readonly xerr: number | undefined) {
    super(
      (xerr ? XBOX_ACCOUNT_MESSAGES[xerr] : undefined) ??
        `Xbox Live refused this account (XErr ${xerr}).`,
    );
  }
}

/** An Xbox data request failed. */
export class XboxApiError extends AppError {
  override name = "XboxApiError";

  constructor(
    readonly url: string,
    readonly status: number,
  ) {
    super(`Xbox Live request failed (${status}).`);
  }
}

/** No connection: a request couldn't reach its server. What's saved on the device still shows. */
export class OfflineError extends AppError {
  override name = "OfflineError";

  constructor() {
    super("You're offline.");
  }
}

/**
 * A sign-in service had a problem of its own (5xx). Unlike a refused sign-in, this doesn't
 * sign you out: trying again later should work.
 */
export class ServiceError extends AppError {
  override name = "ServiceError";
}

/** A failed sign-in response: refused (sign in again), or the service's own trouble. */
export function signInFailure(message: string, status: number): AppError {
  return status >= 500
    ? new ServiceError(`${message} Microsoft's servers are having trouble; try again later.`)
    : new SignInError(message);
}
