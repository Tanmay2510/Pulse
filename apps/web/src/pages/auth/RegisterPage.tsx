import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import { useAuth } from "../../auth/AuthProvider";
import { FormAlert, PasswordField, SubmitButton, TextField } from "../../components/forms";
import { ApiError } from "../../lib/api";
import { AuthLayout } from "./AuthLayout";
import { check, emailRule, formMessage, nameRule, newPasswordRule, safeRedirect } from "./validation";

type Field = "name" | "email" | "password";

export function RegisterPage() {
  const { state, register } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const redirectTo = safeRedirect(params.get("from"));

  const [values, setValues] = useState({ name: "", email: "", password: "" });
  const [touched, setTouched] = useState<Record<Field, boolean>>({ name: false, email: false, password: false });
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [emailTaken, setEmailTaken] = useState<string | null>(null);

  if (state.status === "authenticated") return <Navigate to={redirectTo} replace />;

  const errors: Record<Field, string | undefined> = {
    name: check(nameRule, values.name),
    email:
      check(emailRule, values.email) ??
      (emailTaken && emailTaken === values.email.trim().toLowerCase()
        ? "An account with this email already exists"
        : undefined),
    password: check(newPasswordRule, values.password),
  };
  const show = (field: Field) => (submitted || touched[field] ? errors[field] : undefined);
  const bind = (field: Field) => ({
    value: values[field],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [field]: e.target.value })),
    onBlur: () => setTouched((t) => ({ ...t, [field]: true })),
    error: show(field),
  });

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    setProblem(null);
    if (errors.name || errors.email || errors.password) return;
    setBusy(true);
    try {
      const user = await register(values.name.trim(), values.email.trim(), values.password);
      toast.success(`Welcome to Earth Pulse, ${user.name}!`);
      navigate(redirectTo, { replace: true });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setEmailTaken(values.email.trim().toLowerCase());
      } else {
        setProblem(formMessage(error));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Create your account" subtitle="Save the places you care about and get live alerts.">
      <form noValidate onSubmit={onSubmit} className="space-y-4">
        {problem && <FormAlert>{problem}</FormAlert>}
        <TextField label="Name" autoComplete="name" {...bind("name")} />
        <TextField label="Email" type="email" autoComplete="email" inputMode="email" {...bind("email")} />
        <PasswordField
          label="Password"
          autoComplete="new-password"
          hint="At least 8 characters."
          {...bind("password")}
        />
        <SubmitButton busy={busy}>{busy ? "Creating account…" : "Create account"}</SubmitButton>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        Already have an account?{" "}
        <Link
          to={`/login${params.get("from") ? `?from=${encodeURIComponent(redirectTo)}` : ""}`}
          className="font-medium text-accent underline-offset-2 hover:underline"
        >
          Log in
        </Link>
      </p>
    </AuthLayout>
  );
}
