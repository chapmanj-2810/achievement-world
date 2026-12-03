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
