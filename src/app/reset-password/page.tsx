// FILE: src/app/reset-password/page.tsx
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import RippleLogo from "@/components/RippleLogo";
import { supabase } from "@/lib/supabaseClient";

const FONT = "'Space Grotesk', system-ui, sans-serif";
const MIN_LENGTH = 8;

type Status = "checking" | "ready" | "invalid" | "done";

function inputStyle(focused: boolean): React.CSSProperties {
  return {
    background: "#16151F",
    color: "#F5F2ED",
    border: focused ? "1px solid rgba(255,107,90,0.6)" : "1px solid rgba(255,255,255,0.08)",
    boxShadow: focused ? "0 0 0 3px rgba(255,107,90,0.12)" : "none",
    transition: "border-color 0.15s, box-shadow 0.15s",
  };
}

export default function ResetPasswordPage() {
  const router = useRouter();
  const [status, setStatus] = useState<Status>("checking");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [focus, setFocus] = useState<"pw" | "confirm" | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The email link signs the user in with a short-lived recovery session.
  // supabase-js picks it up from the URL (hash for implicit flow, ?code= for PKCE).
  useEffect(() => {
    let cancelled = false;

    const hasLinkError = /(^|[#?&])error=/.test(window.location.hash + window.location.search);

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (cancelled || hasLinkError) return;
      if ((event === "PASSWORD_RECOVERY" || event === "SIGNED_IN") && session) {
        setStatus("ready");
      }
    });

    (async () => {
      try {
        // Supabase reports a bad/expired link via #error=... or ?error=...
        // Check this first so an existing login session can't mask it.
        const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
        const query = new URLSearchParams(window.location.search);
        if (hash.get("error") || query.get("error")) {
          console.warn(
            "[reset-password] link error:",
            hash.get("error_code") || query.get("error_code")
          );
          if (!cancelled) setStatus("invalid");
          return;
        }

        // PKCE fallback in case the client didn't auto-exchange the code.
        const code = new URLSearchParams(window.location.search).get("code");
        if (code) {
          const { data } = await supabase.auth.getSession();
          if (!data.session) {
            const { error } = await supabase.auth.exchangeCodeForSession(code);
            if (error) console.error("[reset-password] exchange", error.message);
          }
        }

        const { data } = await supabase.auth.getSession();
        if (cancelled) return;
        if (data.session) {
          setStatus("ready");
        } else {
          // Give the URL handler a moment before declaring the link dead.
          setTimeout(async () => {
            if (cancelled) return;
            const { data: again } = await supabase.auth.getSession();
            setStatus((s) => (s === "checking" ? (again.session ? "ready" : "invalid") : s));
          }, 1500);
        }
      } catch (err) {
        console.error("[reset-password] session check", err);
        if (!cancelled) setStatus("invalid");
      }
    })();

    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, []);

  async function handleSubmit() {
    if (password.length < MIN_LENGTH) {
      setError(`Password must be at least ${MIN_LENGTH} characters.`);
      return;
    }
    if (password !== confirm) {
      setError("Passwords don't match.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        setError(
          /same|different/i.test(error.message)
            ? "New password must be different from your old one."
            : error.message || "Couldn't update password. Please try again."
        );
        return;
      }
      setStatus("done");
      // Sign out the recovery session so they log in fresh with the new password.
      try {
        await supabase.auth.signOut();
      } catch (err) {
        console.error("[reset-password] signOut", err);
      }
      setTimeout(() => router.push("/login"), 2000);
    } catch (err) {
      console.error("[reset-password] unexpected", err);
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  const label = (text: string) => (
    <label
      className="block text-xs font-semibold mb-1.5 uppercase tracking-wider"
      style={{ color: "#8B8794", fontFamily: FONT, letterSpacing: "0.05em" }}
    >
      {text}
    </label>
  );

  return (
    <div
      className="min-h-screen flex items-center justify-center p-6 relative overflow-hidden"
      style={{ background: "#0F0E1A" }}
    >
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            "radial-gradient(ellipse 80% 50% at 50% 30%, rgba(255,107,90,0.10) 0%, transparent 60%), radial-gradient(ellipse 60% 40% at 30% 70%, rgba(255,169,77,0.06) 0%, transparent 60%)",
        }}
      />

      <div
        className="w-full max-w-md rounded-2xl p-8 relative z-10"
        style={{
          background: "rgba(22,21,31,0.85)",
          border: "1px solid rgba(255,255,255,0.08)",
          backdropFilter: "blur(8px)",
          boxShadow: "0 24px 64px -16px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,107,90,0.05)",
        }}
      >
        <div className="flex flex-col items-center text-center mb-8">
          <RippleLogo size="lg" />
        </div>

        <h1
          className="text-xl font-bold mb-2"
          style={{ color: "#F5F2ED", fontFamily: FONT, letterSpacing: "-0.01em" }}
        >
          {status === "done" ? "Password updated" : "Set a new password"}
        </h1>

        {status === "checking" && (
          <p className="text-sm" style={{ color: "#8B8794", fontFamily: FONT }}>
            Verifying your reset link…
          </p>
        )}

        {status === "invalid" && (
          <>
            <p className="text-sm mb-6" style={{ color: "#8B8794", fontFamily: FONT }}>
              This reset link is invalid or has expired. Links can only be used once.
            </p>
            <Link
              href="/forgot-password"
              className="block w-full py-3 rounded-xl font-semibold text-center transition-all hover:scale-[1.01]"
              style={{
                background: "linear-gradient(135deg, #FF6B5A 0%, #FF8A5C 100%)",
                color: "#0F0E1A",
                fontFamily: FONT,
              }}
            >
              Request a new link
            </Link>
          </>
        )}

        {status === "done" && (
          <p className="text-sm" style={{ color: "#8B8794", fontFamily: FONT }}>
            You can now sign in with your new password. Redirecting…
          </p>
        )}

        {status === "ready" && (
          <>
            <p className="text-sm mb-6" style={{ color: "#8B8794", fontFamily: FONT }}>
              Choose a new password with at least {MIN_LENGTH} characters.
            </p>

            {label("New password")}
            <input
              className="w-full rounded-lg px-3 py-2.5 mb-4 text-sm outline-none"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onFocus={() => setFocus("pw")}
              onBlur={() => setFocus(null)}
              type="password"
              autoComplete="new-password"
              autoFocus
              style={inputStyle(focus === "pw")}
            />

            {label("Confirm password")}
            <input
              className="w-full rounded-lg px-3 py-2.5 mb-4 text-sm outline-none"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              onFocus={() => setFocus("confirm")}
              onBlur={() => setFocus(null)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !loading) handleSubmit();
              }}
              type="password"
              autoComplete="new-password"
              style={inputStyle(focus === "confirm")}
            />

            {error && (
              <p className="text-sm mb-4" style={{ color: "#FF6B5A", fontFamily: FONT }}>
                {error}
              </p>
            )}

            <button
              onClick={handleSubmit}
              disabled={loading}
              className="w-full py-3 rounded-xl font-semibold transition-all hover:scale-[1.01] active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:scale-100"
              style={{
                background: loading
                  ? "rgba(255,107,90,0.4)"
                  : "linear-gradient(135deg, #FF6B5A 0%, #FF8A5C 100%)",
                color: "#0F0E1A",
                fontFamily: FONT,
              }}
            >
              {loading ? "Updating…" : "Update password"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}