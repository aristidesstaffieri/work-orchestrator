import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Redactor, resolveSecret, SecretResolutionError } from "../../src/core/inputs/secrets.js";

describe("resolveSecret", () => {
  beforeEach(() => {
    delete process.env.SECRETS_TEST_TOKEN;
  });
  afterEach(() => {
    delete process.env.SECRETS_TEST_TOKEN;
  });

  it("resolves env secret using ref as the env-var name", async () => {
    process.env.SECRETS_TEST_TOKEN = "abc";
    const out = await resolveSecret({
      kind: "secret",
      envVar: "API_TOKEN",
      source: "env",
      ref: "SECRETS_TEST_TOKEN",
    });
    expect(out).toEqual({ envVar: "API_TOKEN", value: "abc" });
  });

  it("falls back to envVar if ref is missing", async () => {
    process.env.SECRETS_TEST_TOKEN = "abc";
    const out = await resolveSecret({
      kind: "secret",
      envVar: "SECRETS_TEST_TOKEN",
      source: "env",
    });
    expect(out.value).toBe("abc");
  });

  it("throws when env value is missing", async () => {
    await expect(
      resolveSecret({ kind: "secret", envVar: "API_TOKEN", source: "env", ref: "NOPE_NOT_SET" }),
    ).rejects.toBeInstanceOf(SecretResolutionError);
  });

  it("rejects 1password without ref", async () => {
    await expect(
      resolveSecret({ kind: "secret", envVar: "X", source: "1password" }),
    ).rejects.toBeInstanceOf(SecretResolutionError);
  });

  it("rejects keychain without service:account ref", async () => {
    await expect(
      resolveSecret({ kind: "secret", envVar: "X", source: "keychain", ref: "no-colon" }),
    ).rejects.toBeInstanceOf(SecretResolutionError);
  });
});

describe("Redactor", () => {
  it("scrubs secrets from text", () => {
    const r = new Redactor();
    r.add("supersecret");
    expect(r.scrub("token=supersecret;")).toBe("token=[REDACTED];");
  });

  it("ignores secrets that are too short", () => {
    const r = new Redactor();
    r.add("abc");
    expect(r.size()).toBe(0);
  });
});
