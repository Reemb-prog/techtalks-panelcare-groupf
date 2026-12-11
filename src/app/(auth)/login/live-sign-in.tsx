"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { useAdapters } from "@/components/layout/adapters-provider";
import { BrandMark } from "@/components/layout/brand-mark";
import { roleHome } from "@/components/layout/nav-items";
import { appName } from "../../site";

/** REAL sign-in (PC-S2-02): email and password checked by Supabase Auth; the role comes from the database. */
export function LiveSignIn() {
  const router = useRouter();
  const { auth, signIn } = useAdapters();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});

  // A tab that is already signed in goes straight to its role home.
  useEffect(() => {
    if (auth.status === "signed-in") router.replace(roleHome(auth.session.role));
  }, [auth, router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setFormError(null);
    setFieldErrors({});
    const result = await signIn({ email: email.trim(), password });
    if (result.ok) {
      router.push(roleHome(result.data.role));
      return;
    }
    setPending(false);
    setPassword("");
    setFieldErrors(result.error.fieldErrors ?? {});
    setFormError(result.error.fieldErrors ? null : result.error.message);
  }

  const checking = auth.status === "loading";
  const inputClass =
    "mt-1 min-h-[var(--pc-control-min-height)] w-full rounded-pc-control border border-pc-control-border bg-pc-surface px-3 py-2 aria-[invalid=true]:border-pc-danger-text";

  return (
    <div className="grid min-h-screen bg-pc-surface lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
      <main className="flex flex-col justify-between gap-10 px-5 py-7 sm:px-10 lg:px-14 lg:py-10">
        <header className="flex items-center gap-3">
          <BrandMark />
          <span className="text-[length:var(--pc-type-card)] font-bold">{appName}</span>
        </header>

        <div className="mx-auto w-full max-w-md">
          <h1 className="text-[length:var(--pc-type-page)] leading-[var(--pc-line-page)] font-bold lg:text-[length:var(--pc-type-display)] lg:leading-[var(--pc-line-display)]">
            Sign in to {appName}
          </h1>
          <p className="mt-2 text-pc-muted">Preventive solar maintenance, planned and dispatched in one place.</p>

          <form onSubmit={submit} noValidate className="mt-8 flex flex-col gap-5" aria-describedby={formError ? "sign-in-error" : undefined}>
            {formError ? (
              <p id="sign-in-error" role="alert" className="rounded-pc-card border border-pc-danger-text/25 bg-pc-danger-bg px-4 py-3 text-pc-danger-text">
                {formError}
              </p>
            ) : null}

            <div>
              <label htmlFor="email" className="font-semibold">
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                aria-invalid={fieldErrors.email ? true : undefined}
                aria-describedby={fieldErrors.email ? "email-error" : undefined}
                className={inputClass}
              />
              {fieldErrors.email ? (
                <p id="email-error" className="mt-1 text-[length:var(--pc-type-control)] text-pc-danger-text">
                  {fieldErrors.email[0]}
                </p>
              ) : null}
            </div>

            <div>
              <label htmlFor="password" className="font-semibold">
                Password
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                aria-invalid={fieldErrors.password ? true : undefined}
                aria-describedby={fieldErrors.password ? "password-error" : undefined}
                className={inputClass}
              />
              {fieldErrors.password ? (
                <p id="password-error" className="mt-1 text-[length:var(--pc-type-control)] text-pc-danger-text">
                  {fieldErrors.password[0]}
                </p>
              ) : null}
            </div>

            <button
              type="submit"
              disabled={checking || pending}
              className="min-h-[var(--pc-control-min-height)] w-full rounded-pc-control bg-pc-primary px-4 py-3 font-semibold text-pc-on-primary hover:bg-pc-primary-hover disabled:cursor-not-allowed disabled:bg-pc-disabled disabled:text-pc-muted"
            >
              {pending ? "Signing in…" : "Sign in"}
            </button>
            <p aria-live="polite" className="sr-only">
              {checking ? "Checking for an existing session" : pending ? "Signing in" : ""}
            </p>
          </form>

          <p className="mt-6 text-[length:var(--pc-type-control)] text-pc-muted">
            No account yet? A coordinator creates PanelCare accounts and assigns the role.
          </p>
        </div>

        <footer className="text-[length:var(--pc-type-caption)] leading-[var(--pc-line-caption)] text-pc-muted">
          Customer records are private. Your role decides what you can see.
        </footer>
      </main>

      <aside aria-hidden="true" className="hidden items-center bg-pc-text px-12 text-pc-on-primary lg:flex xl:px-20">
        <div className="max-w-md">
          <BrandMark size={72} />
          <p className="mt-8 max-w-[12ch] text-[length:var(--pc-type-display)] leading-[var(--pc-line-display)] font-semibold tracking-tight">
            Every system on schedule.
          </p>
          <p className="mt-4 max-w-xs text-pc-accent">Upcoming visits, overdue work and expiring warranties at a glance.</p>
        </div>
      </aside>
    </div>
  );
}
