export function parseCredentialKeyConfig(
  key: string | undefined,
  version: string | undefined,
) {
  const credentialKey = key?.trim();
  const credentialKeyVersion = version?.trim();
  if (
    !credentialKey ||
    !/^[A-Za-z0-9_-]{43}$/u.test(credentialKey) ||
    !credentialKeyVersion ||
    !/^[A-Za-z0-9._-]{1,32}$/u.test(credentialKeyVersion)
  ) {
    throw new Error("Credential encryption configuration is invalid.");
  }
  return { credentialKey, credentialKeyVersion };
}
