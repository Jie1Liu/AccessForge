const RETURN_TO_BASE = new URL("https://accessforge.invalid/");
const UNSAFE_RETURN_TO_CHARACTERS = /[\\\u0000-\u001f\u007f]/;

export function safeReturnTo(value: string | null | undefined): string {
  if (
    !value
    || !value.startsWith("/")
    || value.length > 2048
    || UNSAFE_RETURN_TO_CHARACTERS.test(value)
    || /%5c/i.test(value)
  ) return "/";

  try {
    const parsed = new URL(value, RETURN_TO_BASE);
    if (parsed.origin !== RETURN_TO_BASE.origin || parsed.pathname === "/login" || parsed.pathname.startsWith("/login/")) {
      return "/";
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/";
  }
}
