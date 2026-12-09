import { Link } from "react-router-dom";
import { useSiteContent } from "@/lib/useSiteContent";
import { NEWSLETTER_SIGNUP_URL } from "@/lib/newsletter";

export default function SiteFooter() {
  const c = useSiteContent();

  return (
    <footer id="contact" className="noir-contact">
      <div className="noir-foot">
        <span className="noir-micro">{c.footerLeft}</span>
        <a
          className="noir-micro noir-foot-newsletter"
          href={NEWSLETTER_SIGNUP_URL}
          target="_blank"
          rel="noreferrer"
        >
          Newsletter
        </a>
        <Link className="noir-micro noir-foot-newsletter" to="/partner">
          Partner with us
        </Link>
        <span className="noir-micro">{c.footerRight}</span>
      </div>
    </footer>
  );
}
