import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoginForm } from "@/app/login/login-form";

describe("accessible console login", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("associates the token control with its visible label and help", () => {
    render(<LoginForm enabled returnTo="/missions/new" />);

    const token = screen.getByLabelText("Console access token");
    expect(screen.getByRole("heading", { name: "Sign in to the repair workspace" })).toBeInTheDocument();
    expect(token).toBeEnabled();
    expect(token).toHaveAttribute("type", "password");
    expect(token).toHaveAccessibleDescription(/case-sensitive/i);
    expect(screen.getByRole("button", { name: "Sign in securely" })).toBeEnabled();
  });

  it("announces configuration failures and prevents token submission", () => {
    render(
      <LoginForm
        enabled={false}
        initialMessage="Console authentication is not configured safely."
        returnTo="/"
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("not configured safely");
    expect(screen.getByLabelText("Console access token")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Sign in securely" })).toBeDisabled();
  });

  it("moves focus to an authentication error returned after submission", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ detail: "The access token is invalid." }),
    }));
    render(<LoginForm enabled returnTo="/" />);

    await user.type(screen.getByLabelText("Console access token"), "wrong-token");
    await user.click(screen.getByRole("button", { name: "Sign in securely" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("access token is invalid");
    await waitFor(() => expect(alert).toHaveFocus());
  });
});
