---
"@strutvane/ui": patch
---

Signing in to an account with two-factor authentication on now asks for the code instead of saying "The email or password is wrong" (ui#43). Auth answers the correct password of such an account with 401 `two_factor_required`; the sign-in screen and "sign in again" used to treat every 401 as a wrong password, so people reset working passwords.

The form now moves to a second step: the code from the authenticator app, or a recovery code ("Use a recovery code instead"). It sends `POST {auth}/two-factor-challenge` and then reads the actor from `GET {auth}/me`. A wrong code keeps the step and says so, 429 shows the server's wait, and an expired pending sign-in goes back to the password with a reason.

Additions, all backwards compatible: `SessionClient.twoFactorChallenge` (optional on the interface, always implemented by `createSessionClient`), the `TwoFactorChallengeInput` type, `ui.app.twoFactor.*` catalog messages and the `two-factor-challenge` design hook. A custom `session` without `twoFactorChallenge` shows "this sign-in screen cannot ask for the code" for 2FA accounts instead of the wrong-password message.
