import { z } from "zod";

const Email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address."));
const Password = z.string().min(8, "Use at least 8 characters for your password.").max(72);
const Code = z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from the email.");

export const RegisterDto = z.strictObject({
  email: Email,
  password: Password,
  displayName: z.string().trim().min(1).max(60),
});
export type RegisterDto = z.infer<typeof RegisterDto>;

export const LoginDto = z.strictObject({ email: Email, password: z.string().min(1).max(72) });
export type LoginDto = z.infer<typeof LoginDto>;

export const EmailDto = z.strictObject({ email: Email });
export type EmailDto = z.infer<typeof EmailDto>;

export const VerifyEmailDto = z.strictObject({ email: Email, code: Code });
export type VerifyEmailDto = z.infer<typeof VerifyEmailDto>;

export const GoogleDto = z.strictObject({ idToken: z.string().min(1) });
export type GoogleDto = z.infer<typeof GoogleDto>;

export const RefreshDto = z.strictObject({ refreshToken: z.string().min(1) });
export type RefreshDto = z.infer<typeof RefreshDto>;

export const ResetPasswordDto = z.strictObject({ email: Email, code: Code, newPassword: Password });
export type ResetPasswordDto = z.infer<typeof ResetPasswordDto>;
