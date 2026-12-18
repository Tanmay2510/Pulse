import { describe, expect, it } from "vitest";
import { TokenError, bearerToken, denylistKey, signAccessToken, verifyAccessToken } from "../src";

const secret = "a-test-secret-that-is-at-least-32-chars";
const user = { id: "u1", name: "Asha", email: "asha@example.com" };

describe("access tokens", () => {
  it("round-trips: what we sign is what we read back", () => {
    const signed = signAccessToken(user, secret, 900);
    const claims = verifyAccessToken(signed.token, secret);

    expect(claims.sub).toBe("u1");
    expect(claims.email).toBe("asha@example.com");
    expect(claims.jti).toBe(signed.jti);
    expect(claims.exp - claims.iat).toBe(900);
  });

  it("gives every token its own id (jti)", () => {
    expect(signAccessToken(user, secret, 900).jti).not.toBe(signAccessToken(user, secret, 900).jti);
  });

  it("refuses an expired token", () => {
    const signed = signAccessToken(user, secret, 60, Date.now() - 120_000);
    expect(() => verifyAccessToken(signed.token, secret)).toThrow(TokenError);
    try {
      verifyAccessToken(signed.token, secret);
    } catch (error) {
      expect((error as TokenError).reason).toBe("expired");
    }
  });

  it("refuses a token signed with a different secret", () => {
    const signed = signAccessToken(user, "another-secret-another-secret-123456", 900);
    expect(() => verifyAccessToken(signed.token, secret)).toThrow(/Invalid access token/);
  });

  it("refuses a tampered token", () => {
    const [header, payload, signature] = signAccessToken(user, secret, 900).token.split(".");
    const evilPayload = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload!, "base64url").toString()), sub: "admin" })).toString("base64url");
    expect(() => verifyAccessToken(`${header}.${evilPayload}.${signature}`, secret)).toThrow(TokenError);
  });
});

describe("helpers", () => {
  it("reads Bearer tokens", () => {
    expect(bearerToken("Bearer abc.def.ghi")).toBe("abc.def.ghi");
    expect(bearerToken("bearer   xyz")).toBe("xyz");
    expect(bearerToken("Basic abc")).toBeNull();
    expect(bearerToken(undefined)).toBeNull();
  });

  it("names denylist keys", () => {
    expect(denylistKey("j1")).toBe("deny:jti:j1");
  });
});
