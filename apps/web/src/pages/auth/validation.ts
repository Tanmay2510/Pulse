import { z } from "zod";
import { ApiError } from "../../lib/api";

/** The same rules as the server (auth-service), so mistakes show up instantly, before sending. */
export const nameRule = z.string().trim().min(1, "Enter your name").max(60, "Name must be at most 60 characters");
export const emailRule = z.string().trim().pipe(z.email("Enter a valid email address"));
export const newPasswordRule = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must be at most 128 characters");
export const passwordRule = z.string().min(1, "Enter your password");

/** Runs a zod rule and returns its first error message (or undefined if it's fine). */
export function check(rule: z.ZodType, value: unknown): string | undefined {
  const result = rule.safeParse(value);
  return result.success ? undefined : result.error.issues[0]?.message;
}

/**
 * Turns an API error into a friendly sentence for the whole form.
 * The server's messages are already written for people, e.g. "Email or password is incorrect"
 * or "Too many requests. Please wait 42 seconds and try again."
 */
export function formMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : "Something went wrong. Please try again.";
}

/** Only allow redirects back to pages inside this app (never to another website). */
export function safeRedirect(from: string | null): string {
  return from && from.startsWith("/") && !from.startsWith("//") ? from : "/";
}
