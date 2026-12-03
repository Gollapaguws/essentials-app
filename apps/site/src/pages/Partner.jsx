import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import AuthLayout from "@/components/AuthLayout";
import { API_BASE } from "@/lib/apiBase";
import { setPageMeta } from "@/lib/share";

const initial = {
  businessName: "",
  contactName: "",
  email: "",
  phone: "",
  location: "",
  links: "",
  about: "",
};

function fieldError(body) {
  if (body?.statusCode === 429) return "Too many applications just now. Wait a minute, then try again.";
  const message = Array.isArray(body?.message) ? body.message[0] : body?.message;
  return message ?? "The application could not be sent. Try again in a moment.";
}

export default function Partner() {
  useEffect(() => {
    setPageMeta({
      title: "Partner with us",
      description:
        "Run your nights on SONUS. Tell us about your brand and the room you hold down — an administrator reviews every application.",
      path: "/partner",
    });
  }, []);

  const [form, setForm] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState(null);

  const set = (key) => (e) => {
    setForm((prev) => ({ ...prev, [key]: e.target.value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/site/partner-applications`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessName: form.businessName.trim(),
          contactName: form.contactName.trim(),
          email: form.email.trim(),
          phone: form.phone.trim() || undefined,
          location: form.location.trim() || undefined,
          links: form.links.trim() || undefined,
          about: form.about.trim(),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(fieldError({ ...body, statusCode: res.status }));
      }
      setSent(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title="PARTNER WITH US"
      subtitle="Run your nights on SONUS. Tell us about the brand and the room — an administrator reads every application and decides."
      footer={
        <div className="noir-auth-foot">
          <Link to="/" className="noir-quiet-link">
            Back to the front page
          </Link>
        </div>
      }
    >
      {sent ? (
        <div className="noir-auth-stack">
          <p className="noir-auth-note">
            Application received for <strong>{form.businessName.trim()}</strong>. If it is approved
            we will reach out to <strong>{form.email.trim()}</strong> with the login for your
            workspace.
          </p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="noir-auth-stack">
          <div className="noir-fieldgroup">
            <label className="noir-label" htmlFor="businessName">
              Brand / workspace name
            </label>
            <input
              id="businessName"
              className="noir-field"
              required
              maxLength={80}
              autoComplete="organization"
              placeholder="Nightshift Presents"
              value={form.businessName}
              onChange={set("businessName")}
            />
          </div>
          <div className="noir-fieldgroup">
            <label className="noir-label" htmlFor="contactName">
              Your name
            </label>
            <input
              id="contactName"
              className="noir-field"
              required
              maxLength={80}
              autoComplete="name"
              placeholder="Nia Nkosi"
              value={form.contactName}
              onChange={set("contactName")}
            />
          </div>
          <div className="noir-fieldgroup">
            <label className="noir-label" htmlFor="email">
              Email
            </label>
            <input
              id="email"
              className="noir-field"
              type="email"
              required
              autoComplete="email"
              placeholder="you@example.com"
              value={form.email}
              onChange={set("email")}
            />
          </div>
          <div className="noir-fieldgroup">
            <label className="noir-label" htmlFor="phone">
              Phone <span className="noir-optional">(optional)</span>
            </label>
            <input
              id="phone"
              className="noir-field"
              type="tel"
              maxLength={30}
              autoComplete="tel"
              placeholder="+27 …"
              value={form.phone}
              onChange={set("phone")}
            />
          </div>
          <div className="noir-fieldgroup">
            <label className="noir-label" htmlFor="location">
              City / area <span className="noir-optional">(optional)</span>
            </label>
            <input
              id="location"
              className="noir-field"
              maxLength={120}
              autoComplete="address-level2"
              placeholder="Braamfontein, Johannesburg"
              value={form.location}
              onChange={set("location")}
            />
          </div>
          <div className="noir-fieldgroup">
            <label className="noir-label" htmlFor="links">
              Links to your nights <span className="noir-optional">(optional)</span>
            </label>
            <input
              id="links"
              className="noir-field"
              maxLength={500}
              inputMode="url"
              placeholder="Instagram, TikTok, mixtapes…"
              value={form.links}
              onChange={set("links")}
            />
          </div>
          <div className="noir-fieldgroup">
            <label className="noir-label" htmlFor="about">
              What do you run?
            </label>
            <textarea
              id="about"
              className="noir-field"
              required
              rows={5}
              maxLength={2000}
              placeholder="The sound, the room, how often, and the crowd you hold down."
              value={form.about}
              onChange={set("about")}
            />
          </div>
          {error && (
            <p className="noir-auth-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="noir-auth-primary" disabled={loading}>
            {loading ? "Sending…" : "Apply to partner"}
          </button>
        </form>
      )}
    </AuthLayout>
  );
}
