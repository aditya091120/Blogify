Authentication answers a simple question: “Who is making this request?” A login system must answer it reliably on every protected request, without asking the user to enter a password each time. JSON Web Tokens (JWTs) are one way to carry signed claims between a client and a server. They are useful, but a token is not a complete authentication system by itself.

## Authentication and authorization are different

Authentication establishes an identity, usually after a user proves control of an account with credentials or another approved factor. Authorization decides what that identity may do. A valid login does not automatically grant access to every record or administrative action. Each protected operation still needs an authorization check for the specific resource and action.

## What a JWT contains

A JWT is commonly represented as three Base64URL-encoded sections separated by periods:

```text
header.payload.signature
```

The **header** describes token metadata, such as the signing algorithm and token type. The **payload** contains claims: facts about the subject or the token's intended use. The **signature** lets a verifier detect whether the signed content has been changed and whether it was produced by a trusted signer.

Base64URL encoding is not encryption. Anyone who obtains a typical signed JWT can decode its header and payload. Do not put passwords, recovery codes, private data, or other secrets in claims. Keep tokens small and include only the data the server needs for the intended purpose.

Claims can include a subject (`sub`), an issuer (`iss`), an audience (`aud`), and time constraints such as expiration (`exp`). Applications should validate relevant claims rather than merely checking that a signature can be verified.

## A typical login flow

1. The client sends credentials over HTTPS to a login endpoint.
2. The server validates the input and compares the supplied password using the account's password-hashing process.
3. If authentication succeeds, the server creates a short-lived access token with appropriate claims.
4. The client stores or receives the token using a deliberate transport strategy.
5. On a protected request, the server verifies the token and then checks authorization for the requested resource.
6. When the access token expires, the client signs in again or uses a separate refresh-token flow.

Passwords should be stored using a password-hashing algorithm designed for passwords, with salts and appropriate work factors. They should never be stored as plaintext or as a fast general-purpose hash. Login endpoints also need rate limiting, careful error messages, and monitoring for suspicious behavior.

## Access tokens and refresh tokens

An access token is presented to APIs and should usually have a limited lifetime and narrow purpose. A refresh token is used to request a new access token, so it is more sensitive and should be handled with stricter controls. A refresh-token design often tracks token families or sessions on the server, rotates a refresh token after use, and can revoke a session when a token is reused or a user signs out.

There is no single expiration duration that fits every system. Choose one based on the risk of exposure, user experience, and ability to revoke sessions. A signed JWT can remain cryptographically valid until expiry even after a user's account is disabled, unless the application also checks server-side state or uses a revocation strategy.

## Verifying a JWT in Express

A middleware can read a token, verify its signature and claims, attach a trusted identity to the request, and pass control onward. The following example illustrates the flow; key management and the token issuer must be designed for the deployment.

```js
const jwt = require("jsonwebtoken");

function requireAuthentication(req, res, next) {
  const token = readTokenFromRequest(req);
  if (!token) {
    return res.status(401).json({ error: "Authentication required" });
  }

  try {
    const claims = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: "https://accounts.example.test",
      audience: "blog-api",
    });

    req.auth = { userId: claims.sub };
    return next();
  } catch (error) {
    return res.status(401).json({ error: "Invalid or expired credentials" });
  }
}
```

`readTokenFromRequest` is intentionally left to the application's chosen transport. `jwt.verify` is essential here; decoding a token without verifying it does not establish trust. The verification settings must match the issuer's configuration. After authentication, route logic should still check whether `req.auth.userId` can perform the requested action.

## Cookie-based authentication

For browser applications, an HTTP-only cookie can keep JavaScript from reading the token directly. Set `Secure` when the site is served over HTTPS, choose an appropriate `SameSite` policy, and scope the cookie's path and lifetime narrowly. The server should clear the cookie during logout and should not rely on client-side code to remove server authorization.

Cookies are attached automatically by browsers, which means cross-site request forgery (CSRF) must be considered. `SameSite` can reduce risk but is not a universal replacement for a CSRF defense. Depending on the application, use an anti-CSRF token, origin checks, and careful handling of state-changing methods. Cross-origin API configurations should allow only expected origins and should not combine credentialed requests with a permissive wildcard origin.

If a token is stored in browser-accessible storage, injected script can potentially read it. Preventing cross-site scripting (XSS) with output encoding, content security policy, safe dependencies, and careful DOM handling is therefore essential. There is no storage option that removes the need to protect the application.

## Security practices that age well

- Use HTTPS for login and authenticated traffic.
- Keep signing keys out of source control; use managed secrets and rotate them deliberately.
- Pin acceptable algorithms during verification; do not trust an unverified header to choose arbitrary verification behavior.
- Validate issuer, audience, expiration, and any application-specific claims.
- Keep claims minimal and treat them as visible to the token holder.
- Use short-lived access tokens and a designed revocation or refresh strategy.
- Validate authorization on every protected action, including ownership of a specific record.
- Avoid logging raw tokens, passwords, or sensitive claims.
- Plan for key rotation and compromise before an incident occurs.

JWTs are not always the right answer. Traditional server-side sessions can be easier to revoke and manage for some applications. Select the mechanism that fits the client types, threat model, deployment, and operational needs.

## Conclusion

JWTs are signed containers for claims, not encrypted secrets and not proof that every requested action is allowed. A sound login system validates credentials, issues purpose-limited tokens, verifies signatures and claims, and separately enforces authorization. Cookie settings, CSRF defenses, XSS prevention, expiration, revocation, and key management all belong in the design. Treat the token as one component of a security system rather than the system itself.
