import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import { useAuth } from "../../auth/AuthProvider";
import { FormAlert, PasswordField, SubmitButton, TextField } from "../../components/forms";
import { AuthLayout } from "./AuthLayout";
import { check, emailRule, formMessage, passwordRule, safeRedirect } from "./validation";

export function LoginPage() {
  const { state, login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const redirectTo = safeRedirect(params.get("from"));

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [touched, setTouched] = useState({ email: false, password: false });
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (state.status === "authenticated") return <Navigate to={redirectTo} replace />;

  const errors = { email: check(emailRule, email), password: check(passwordRule, password) };
  const show = (field: keyof typeof errors) => (submitted || touched[field] ? errors[field] : undefined);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    setProblem(null);
    if (errors.email || errors.password) return;
    setBusy(true);
    try {
      const user = await login(email.trim(), password);
      toast.success(`Welcome back, ${user.name}!`);
      navigate(redirectTo, { replace: true });
    } catch (error) {
      setProblem(formMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Log in" subtitle="Welcome back. Let's see what the planet is up to.">
      <form noValidate onSubmit={onSubmit} className="space-y-4">
        {problem && <FormAlert>{problem}</FormAlert>}
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, email: true }))}
          error={show("email")}
        />
        <PasswordField
          label="Password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, password: true }))}
          error={show("password")}
        />
        <SubmitButton busy={busy}>{busy ? "Logging in…" : "Log in"}</SubmitButton>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        New here?{" "}
        <Link
          to={`/register${params.get("from") ? `?from=${encodeURIComponent(redirectTo)}` : ""}`}
          className="font-medium text-accent underline-offset-2 hover:underline"
        >
          Create an account
        </Link>
      </p>
    </AuthLayout>
  );
}
