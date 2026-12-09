import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { signInWithGoogle } from "@/lib/auth";
import { authCallbackUrl } from "@/lib/supabase";
import AuthLayout from "@/components/AuthLayout";
import GoogleIcon from "@/components/GoogleIcon";
import { setPageMeta } from "@/lib/share";

/** Public sign-up. Guests use Google; an admin assigns DJ/venue/promoter roles. */
export default function Register() {
  useEffect(() => {
    setPageMeta({
      title: "Create an account",
      description:
        "Create a SONUS account with Google to RSVP to nights and, once approved, to manage events, lineups and ticketing.",
      path: "/register",
    });
  }, []);

  const [error, setError] = useState(null);

  const google = () => {
    setError(null);
    signInWithGoogle(authCallbackUrl).catch(() =>
      setError("Google sign-up did not finish. Try again."),
    );
  };

  return (
    <AuthLayout
      title="JOIN THE LIST"
      subtitle="Create a guest account. Your name goes on the door for every night you book."
      footer={
        <div className="noir-auth-foot">
          <span>Already have an account?</span>
          <Link to="/login" className="noir-quiet-link noir-quiet-link--gold">
            Sign in
          </Link>
        </div>
      }
    >
      <div className="noir-auth-stack">
        <button type="button" onClick={google} className="noir-auth-google">
          <GoogleIcon className="w-4 h-4" />
          Continue with Google
        </button>
        <p className="noir-auth-note">
          One click, and your guest account is ready. An admin upgrades staff accounts later.
        </p>

        {error && (
          <p className="noir-auth-error" role="alert">
            {error}
          </p>
        )}

        <p className="noir-auth-note">
          By creating an account you agree to our <Link to="/privacy">Privacy Notice</Link>. We use
          your email for sign-in, your door pass and account notices.
        </p>
      </div>
    </AuthLayout>
  );
}
