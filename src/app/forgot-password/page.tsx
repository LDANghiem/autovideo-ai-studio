// FILE: src/app/forgot-password/page.tsx
"use client";

import { useState } from "react";
import Link from "next/link";
import RippleLogo from "@/components/RippleLogo";
import { supabase } from "@/lib/supabaseClient";

const FONT = "'Space Grotesk', system-ui, sans-serif";

function inputStyle(focused: boolean): React.CSSProperties {
  return {
    background: "#16151F",
    color: "#F5F2ED",
    border: focused ? "1px solid rgba(255,107,90,0.6)" : "1px solid rgba(255,255,255,0.08)",
    boxShadow: focused ? "0 0 0 3px rgba(255,107,90,0.12)" : "none",
    transition: "border-color 0.15s, box-shadow 0.15s",
  };
}

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [focused, setFocused] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    const trimmed = email.trim();
    if (!trimmed || !/^\S+@\S+\.\S+$/.test(trimmed)) {
      setError("Please enter a valid email address.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(trimmed, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      // Rate-limit errors are worth surfacing; anything else we hide so we
      // never reveal whether an account exists for this email.
      if (error && /rate|too many|seconds/i.test(error.message)) {
        setError("Too many requests. Please wait a minute and try again.");
      } else {
        if (error) console.error("[forgot-password]", error.message);
        setSent(true);
      }
    } catch (err) {
      console.error("[forgot-password] unexpected", err);
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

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
          Reset your password
        </h1>

        {sent ? (
          <>
            <p className="text-sm mb-6" style={{ color: "#8B8794", fontFamily: FONT }}>
              If an account exists for <span style={{ color: "#F5F2ED" }}>{email.trim()}</span>,
              you&apos;ll get an email with a reset link in a minute or two. Check your spam
              folder if you don&apos;t see it.
            </p>
            <button
              onClick={() => {
                setSent(false);
                setError(null);
              }}
              className="w-full py-3 rounded-xl font-semibold transition-all hover:scale-[1.01] active:scale-[0.99] mb-4"
              style={{
                background: "transparent",
                color: "#F5F2ED",
                border: "1px solid rgba(255,255,255,0.12)",
                fontFamily: FONT,
              }}
            >
              Use a different email
            </button>
          </>
        ) : (
          <>
            <p className="text-sm mb-6" style={{ color: "#8B8794", fontFamily: FONT }}>
              Enter the email you signed up with and we&apos;ll send you a link to set a new
              password.
            </p>

            <label
              className="block text-xs font-semibold mb-1.5 uppercase tracking-wider"
              style={{ color: "#8B8794", fontFamily: FONT, letterSpacing: "0.05em" }}
            >
              Email
            </label>
            <input
              className="w-full rounded-lg px-3 py-2.5 mb-4 text-sm outline-none"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !loading) handleSubmit();
              }}
              placeholder="you@example.com"
              type="email"
              autoComplete="email"
              autoFocus
              style={inputStyle(focused)}
            />

            {error && (
              <p className="text-sm mb-4" style={{ color: "#FF6B5A", fontFamily: FONT }}>
                {error}
              </p>
            )}

            <button
              onClick={handleSubmit}
              disabled={loading}
              className="w-full py-3 rounded-xl font-semibold transition-all hover:scale-[1.01] active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:scale-100 mb-4"
              style={{
                background: loading
                  ? "rgba(255,107,90,0.4)"
                  : "linear-gradient(135deg, #FF6B5A 0%, #FF8A5C 100%)",
                color: "#0F0E1A",
                fontFamily: FONT,
              }}
            >
              {loading ? "Sending…" : "Send reset link"}
            </button>
          </>
        )}

        <div className="text-center">
          <Link
            href="/login"
            className="text-sm hover:underline"
            style={{ color: "#8B8794", fontFamily: FONT }}
          >
            ← Back to sign in
          </Link>
        </div>
      </div>
    </div>
  );
}