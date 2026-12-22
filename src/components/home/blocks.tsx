import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowRight,
  CaretDown,
  ChatText,
  Check,
  Image as ImageIcon,
  Link as LinkIcon,
  Lock,
  Phone,
  WarningCircle,
} from "@phosphor-icons/react";
import { CheckInput, type CheckInputSnapshot } from "@/components/CheckInput";
import { RiskResultCard, type CheckResult } from "@/components/RiskResultCard";
import { recallCheck, rememberCheck, type CheckMemory } from "@/lib/check-memory";
import { morphHeroLayout } from "@/lib/hero-morph";
import { useLang } from "@/lib/lang-context";
import { getPublicEmergencyContacts } from "@/lib/risk/public-emergency-contacts";
import { HOME_COPY } from "./home-copy";

/**
 * Homepage blocks reused by inner pages (/check, /emergency) so the checker,
 * "what you can check" cards and urgent call cards look and behave the same
 * everywhere.
 */

// Icons follow the order of `kinds.items` in the copy.
const KIND_ICONS = [Phone, LinkIcon, ChatText, ImageIcon] as const;

/**
 * Hero row shared by `/` and `/check`: the page copy (children) and the
 * checker. Once a check is sent on a wide screen the copy steps aside and the
 * checker spans the row, with the text and the verdict side by side. Back from
 * a page opened from the verdict brings the same check back (tab memory only).
 */
export function HeroGrid({ children }: { children: ReactNode }) {
  const { lang } = useLang();
  const page = useLocation({ select: (location) => location.pathname });
  const [restored] = useState(() => recallCheck(page, lang));
  const [expanded, setExpanded] = useState(Boolean(restored?.result || restored?.metaResponse));
  // Sending a check widens the checker; "Clear" brings the first layout back.
  // On wide screens both directions morph instead of snapping.
  const changeExpanded = (next: boolean) => {
    if (next !== expanded) morphHeroLayout(() => setExpanded(next));
  };

  return (
    <div className={`vp-shell vp-hero-grid${expanded ? " is-result" : ""}`}>
      {children}
      <HeroChecker
        page={page}
        restored={restored}
        expanded={expanded}
        onExpandedChange={changeExpanded}
      />
    </div>
  );
}

/** "What you get": under the form at first, in the result column once widened. */
function CheckerPromise() {
  const { lang } = useLang();
  const copy = HOME_COPY[lang].hero;
  const labelId = useId();
  return (
    <>
      <p className="vp-get-label" id={labelId}>
        {copy.getLabel}
      </p>
      <ul className="vp-get" aria-labelledby={labelId}>
        {copy.get.map(([title, detail]) => (
          <li key={title}>
            <strong>{title}</strong>
            <small>{detail}</small>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The framed checker card: live CheckInput, short result and full breakdown. */
function HeroChecker({
  page,
  restored,
  expanded,
  onExpandedChange,
}: {
  page: string;
  restored: CheckMemory | null;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}) {
  const { lang } = useLang();
  const copy = HOME_COPY[lang].hero;
  const [result, setResult] = useState<CheckResult | null>(restored?.result ?? null);
  const [detailsOpen, setDetailsOpen] = useState(restored?.detailsOpen ?? false);
  const snapshotRef = useRef<CheckInputSnapshot | null>(null);

  const remember = (snapshot: CheckInputSnapshot, open: boolean) => {
    snapshotRef.current = snapshot;
    rememberCheck(page, lang, { ...snapshot, detailsOpen: open });
  };

  // Keep the memory in step with the breakdown toggle and a language switch.
  useEffect(() => {
    if (snapshotRef.current) {
      rememberCheck(page, lang, { ...snapshotRef.current, detailsOpen });
    }
  }, [page, lang, detailsOpen]);

  return (
    <div className={`vp-checker${expanded ? " is-expanded" : ""}`} id="checker">
      <div className="vp-checker-head">
        <span className="vp-checker-label">{copy.checkerLabel}</span>
      </div>
      <div className="vp-checker-body">
        <h2>{copy.checkerTitle}</h2>
        <CheckInput
          initial={restored}
          onResult={(next) => {
            setResult(next);
            setDetailsOpen(false);
          }}
          onSubmitStart={() => onExpandedChange(true)}
          onCleared={() => onExpandedChange(false)}
          onSnapshot={(snapshot) => remember(snapshot, detailsOpen)}
          outcomeIdle={
            expanded ? (
              <div className="vp-outcome-idle">
                <CheckerPromise />
              </div>
            ) : null
          }
          resultTool={
            <button
              type="button"
              className="vp-details-toggle"
              aria-expanded={detailsOpen}
              aria-controls="check-details"
              onClick={() => setDetailsOpen((open) => !open)}
            >
              {detailsOpen ? copy.hideDetails : copy.details}
              <CaretDown weight="bold" aria-hidden="true" />
            </button>
          }
        >
          {result && detailsOpen && (
            <div className="vp-details" id="check-details">
              <RiskResultCard result={result} />
            </div>
          )}
        </CheckInput>
      </div>
      <div className="vp-checker-foot">
        {!result && !expanded && <CheckerPromise />}
        <p className="vp-checker-privacy">
          <Lock aria-hidden="true" />
          {copy.privacy}
        </p>
      </div>
    </div>
  );
}

/** "✓ Free ✓ No signup …" inline reassurance row. */
export function HeroChips({ extra }: { extra?: string }) {
  const { lang } = useLang();
  const chips = HOME_COPY[lang].hero.chips;
  return (
    <ul className="vp-chips">
      {[...chips, ...(extra ? [extra] : [])].map((chip) => (
        <li key={chip}>
          <Check weight="bold" aria-hidden="true" />
          {chip}
        </li>
      ))}
    </ul>
  );
}

/** Red "already sent a code or money?" exit: an in-page anchor or the guide. */
export function UrgentPlaque({ target }: { target: "#help" | "/emergency" }) {
  const { lang } = useLang();
  const copy = HOME_COPY[lang].hero;
  const body = (
    <>
      <span className="vp-plaque-icon" aria-hidden="true">
        <WarningCircle weight="bold" />
      </span>
      <span>
        <strong>{copy.urgentTitle}</strong>
        <span>{copy.urgentText}</span>
      </span>
      {target === "#help" ? (
        <ArrowDown className="vp-plaque-arrow" weight="bold" aria-hidden="true" />
      ) : (
        <ArrowRight className="vp-plaque-arrow" weight="bold" aria-hidden="true" />
      )}
    </>
  );
  return target === "#help" ? (
    <a className="vp-plaque" href="#help">
      {body}
    </a>
  ) : (
    <Link className="vp-plaque" to="/emergency">
      {body}
    </Link>
  );
}

/** Nubo spec cards: phone, link, message, screenshot. */
export function KindsBand() {
  const { lang } = useLang();
  const copy = HOME_COPY[lang].kinds;
  return (
    <div className="vp-shell vp-kinds">
      <div className="vp-rowhead">
        <h2>
          <span aria-hidden="true" />
          {copy.label}
        </h2>
        <i aria-hidden="true" />
        <p>{copy.note}</p>
      </div>
      <div className="vp-kinds-grid">
        {copy.items.map((item, index) => {
          const Icon = KIND_ICONS[index];
          return (
            <article className="vp-kind" key={item.name}>
              <div className="vp-kind-top">
                <span className="vp-kind-name">
                  <span className="vp-kind-icon" aria-hidden="true">
                    <Icon weight="bold" />
                  </span>
                  {item.name}
                </span>
                <span className="vp-kind-index">{String(index + 1).padStart(2, "0")}</span>
              </div>
              <h3>{item.title}</h3>
              <p>{item.text}</p>
              <div className="vp-kind-foot">
                <span>{copy.example}</span>
                <code translate="no">{item.sample}</code>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

/** Nubo pricing-style call cards built from the verified emergency directory. */
export function UrgentPlans() {
  const { lang } = useLang();
  const copy = HOME_COPY[lang].urgent;
  const contacts = getPublicEmergencyContacts(lang);
  return (
    <div className="vp-plans">
      {contacts.map((contact, index) => {
        const card = copy.cards[contact.dial];
        return (
          <article key={contact.dial} className="vp-plan">
            <div className="vp-plan-head">
              <div className="vp-plan-top">
                <span className="vp-plan-index">{String(index + 1).padStart(2, "0")}</span>
                {card?.tag && (
                  <span className={`vp-tag${index === 0 ? " vp-tag--alert" : ""}`}>{card.tag}</span>
                )}
              </div>
              <h3 className="vp-plan-title">{contact.title}</h3>
              <p>{card?.text ?? contact.note}</p>
            </div>
            <div className="vp-plan-body">
              <span className="vp-plan-number" translate="no">
                {contact.number}
              </span>
              <a
                className="vp-pill vp-pill--dark vp-plan-call"
                href={`tel:${contact.dial}`}
                aria-label={`${copy.call}: ${contact.title}, ${contact.number}`}
              >
                <span className="vp-pill-dot" aria-hidden="true">
                  <Phone weight="fill" />
                </span>
                {copy.call}
              </a>
            </div>
            {card && card.when.length > 0 && (
              <div className="vp-plan-when">
                <span>{copy.when}</span>
                <ul>
                  {card.when.map((item) => (
                    <li key={item}>
                      <span aria-hidden="true">
                        <Check weight="bold" />
                      </span>
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
