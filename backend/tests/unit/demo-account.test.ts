import type { User } from "@supabase/supabase-js";
import { DEFAULT_DEMO_ACCOUNT, ensureDemoAccount } from "../../src/seed/demo-account";

function fakeAdmin(users: Partial<User>[] = []) {
  return {
    listUsers: jest.fn(async () => ({ data: { users, aud: "authenticated" }, error: null })),
    createUser: jest.fn(async () => ({ data: { user: null }, error: null })),
    updateUserById: jest.fn(async () => ({ data: { user: null }, error: null })),
  };
}

describe("ensureDemoAccount", () => {
  it("creates the account with its email already confirmed", async () => {
    const admin = fakeAdmin([{ id: "other", email: "someone@example.com" }]);

    await expect(ensureDemoAccount(admin as never)).resolves.toBe("created");

    expect(admin.createUser).toHaveBeenCalledWith({
      email: "test@example.com",
      password: "test@123",
      email_confirm: true,
      user_metadata: { display_name: "Test" },
    });
    expect(admin.updateUserById).not.toHaveBeenCalled();
  });

  it("resets the password of an existing account instead of duplicating it", async () => {
    const admin = fakeAdmin([{ id: "u-1", email: "TEST@example.com" }]);

    await expect(ensureDemoAccount(admin as never)).resolves.toBe("updated");

    expect(admin.updateUserById).toHaveBeenCalledWith("u-1", {
      password: DEFAULT_DEMO_ACCOUNT.password,
      email_confirm: true,
      user_metadata: { display_name: "Test" },
    });
    expect(admin.createUser).not.toHaveBeenCalled();
  });

  it("throws what Supabase refuses", async () => {
    const admin = fakeAdmin();
    admin.createUser.mockResolvedValueOnce({ data: { user: null }, error: new Error("weak password") as never });

    await expect(ensureDemoAccount(admin as never)).rejects.toThrow("weak password");
  });
});
