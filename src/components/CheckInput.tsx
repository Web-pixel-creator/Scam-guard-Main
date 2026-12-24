import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  ArrowRight as SignalArrowRight,
  Check,
  CheckCircle as SignalCheckCircle,
  Sparkle as SignalSparkle,
  SpeakerHigh,
  Stop,
  Trash,
  UploadSimple,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { useLang } from "@/lib/lang-context";
import { t, type Lang } from "@/lib/i18n";
import { safeCheckErrorMessage, safeClientErrorReason } from "@/lib/client-error";
import { useServerFn } from "@tanstack/react-start";
import {
  checkInput,
  issueOcrTicket,
  ocrExtract,
  type MetaIntentCheckResult,
} from "@/lib/check.functions";
import type { CheckResult } from "./RiskResultCard";
import { Pill } from "@/components/viper/kit";
import { REASON_LABELS } from "@/lib/risk/rules";
import { resultSteps } from "@/lib/risk/result-steps";
import { reportedBankSms } from "@/lib/risk/reported-bank-sms";
import { displayRiskScore } from "@/lib/risk/display-score";
import { resultScrollOffset } from "@/lib/check-result-scroll";
import type { CheckMemory } from "@/lib/check-memory";
import { createWebOcrLifecycle, type WebOcrSelection } from "@/lib/web-ocr-lifecycle";
import { digestWebOcrImage } from "@/lib/web-ocr-image-digest";

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MIN_INPUT_CHARS = 3;
const MAX_INPUT_CHARS = 2000;

// Homepage ("signal") copy. The field starts empty: a prefilled sample with a
// ready-made red verdict read as the visitor's own result in user review.
// Examples avoid phone numbers: any +998 sample may belong to a real person.
const SIGNAL_COPY = {
  ru: {
    examplesLabel: "Примеры",
    examples: [
      {
        label: "SMS «из банка»",
        sample:
          "Служба безопасности банка: зафиксирована подозрительная операция. Назовите код из SMS, чтобы отменить перевод.",
      },
      {
        label: "Ссылка на оплату",
        sample: "Посылка не доставлена. Оплатите 27 000 сум, иначе вернём: uzpost-pay.top",
      },
      {
        label: "Приложение «для защиты»",
        sample:
          "Ваша карта под угрозой. Установите защитное приложение банка: bank-zashita.top/app.apk",
      },
    ],
    inputLabel: "Что проверить",
    placeholder: "Вставьте текст сообщения, номер или ссылку…",
    attach: "Прикрепить фото",
    clear: "Очистить",
    reading: "Читаем…",
    check: "Проверить риск",
    checking: "Проверяем…",
    loadingTitle: "Проверяем признаки обмана",
    loadingOcr: "Читаем скриншот",
    loadingSub: "Ссылки, давление, просьбы о кодах и переводах",
    resultLabel: "Результат проверки",
    verdict: {
      safe: ["Явных признаков обмана нет"],
      unknown: ["Недостаточно данных"],
      suspicious: ["Подозрительно", "Будьте осторожны"],
      high_risk: ["Опасно", "Похоже на обман"],
    },
    scoreLabel: "Риск: {score} из 100",
    noReasons: "По этому тексту нельзя сказать точно, безопасно ли это",
    next: "Что сделать сейчас",
    readAloud: "Прочитать вслух",
    stopReading: "Остановить чтение",
    urgentAction: "Уже отправили код или деньги? Срочные шаги",
    screenshot: "Скриншот",
    ocrStep1: "Шаг 1 из 2 · Подтвердите распознавание",
    ocrNotSent: "Файл ещё не отправлен",
    ocrStep2: "Шаг 2 из 2 · Текст распознан",
    ocrRecognized:
      "Проверьте текст (лишнее можно убрать) и нажмите кнопку ниже, чтобы проверить риск.",
    ocrCheckBtn: "Проверить текст со скриншота",
    checkedFromScreenshot: "Проверено со скриншота:",
    ocrText: "Текст со скриншота",
    removeShot: "Удалить скриншот",
  },
  uz: {
    examplesLabel: "Misollar",
    examples: [
      {
        label: "SMS «bankdan»",
        sample:
          "Bank xavfsizlik xizmati: shubhali amaliyot qayd etildi. O‘tkazmani bekor qilish uchun SMS-kodni ayting.",
      },
      {
        label: "To‘lov havolasi",
        sample:
          "Posilkangiz yetkazilmadi. 27 000 so‘m to‘lang, aks holda qaytariladi: uzpost-pay.top",
      },
      {
        label: "«Himoya» ilovasi",
        sample:
          "Kartangiz xavf ostida. Bankning himoya ilovasini o‘rnating: bank-himoya.top/app.apk",
      },
    ],
    inputLabel: "Nimani tekshirish kerak",
    placeholder: "Xabar matni, raqam yoki havolani joylashtiring…",
    attach: "Rasm qo‘shish",
    clear: "Tozalash",
    reading: "O‘qilmoqda…",
    check: "Xavfni tekshirish",
    checking: "Tekshirilmoqda…",
    loadingTitle: "Aldov belgilarini tekshiryapmiz",
    loadingOcr: "Skrinshot o‘qilmoqda",
    loadingSub: "Havolalar, bosim, kod va pul o‘tkazish so‘rovlari",
    resultLabel: "Tekshiruv natijasi",
    verdict: {
      safe: ["Aniq aldov belgilari yo‘q"],
      unknown: ["Ma’lumot yetarli emas"],
      suspicious: ["Shubhali", "Ehtiyot bo‘ling"],
      high_risk: ["Xavfli", "Aldovga o‘xshaydi"],
    },
    scoreLabel: "Xavf: {score} / 100",
    noReasons: "Bu matn bo‘yicha xavfsiz yoki xavfli ekanini aniq aytib bo‘lmaydi",
    next: "Hozir nima qilish kerak",
    readAloud: "Ovoz chiqarib o‘qish",
    stopReading: "O‘qishni to‘xtatish",
    urgentAction: "Kod yoki pul yuborib qo‘ydingizmi? Shoshilinch qadamlar",
    screenshot: "Skrinshot",
    ocrStep1: "1/2-qadam · O‘qishni tasdiqlang",
    ocrNotSent: "Fayl hali yuborilmagan",
    ocrStep2: "2/2-qadam · Matn aniqlandi",
    ocrRecognized:
      "Matnni tekshiring (ortiqchasini o‘chirishingiz mumkin) va pastdagi tugmani bosing.",
    ocrCheckBtn: "Skrinshot matnini tekshirish",
    checkedFromScreenshot: "Skrinshotdan tekshirildi:",
    ocrText: "Skrinshotdagi matn",
    removeShot: "Skrinshotni o‘chirish",
  },
  en: {
    examplesLabel: "Examples",
    examples: [
      {
        label: "“Bank” SMS",
        sample:
          "Bank security service: a suspicious transaction was detected. Tell us the SMS code to cancel the transfer.",
      },
      {
        label: "Payment link",
        sample:
          "Your parcel was not delivered. Pay 27,000 UZS or it will be returned: uzpost-pay.top",
      },
      {
        label: "“Protection” app",
        sample: "Your card is at risk. Install the bank’s protection app: bank-secure.top/app.apk",
      },
    ],
    inputLabel: "What to check",
    placeholder: "Paste the message text, number or link…",
    attach: "Attach photo",
    clear: "Clear",
    reading: "Reading…",
    check: "Check the risk",
    checking: "Checking…",
    loadingTitle: "Checking for scam signs",
    loadingOcr: "Reading the screenshot",
    loadingSub: "Links, pressure, requests for codes and transfers",
    resultLabel: "Check result",
    verdict: {
      safe: ["No clear scam signs"],
      unknown: ["Not enough data"],
      suspicious: ["Suspicious", "Be careful"],
      high_risk: ["Danger", "Likely a scam"],
    },
    scoreLabel: "Risk: {score} / 100",
    noReasons: "This text alone is not enough to confirm whether it is safe",
    next: "What to do now",
    readAloud: "Read aloud",
    stopReading: "Stop reading",
    urgentAction: "Already sent a code or money? Urgent steps",
    screenshot: "Screenshot",
    ocrStep1: "Step 1 of 2 · Confirm screenshot scan",
    ocrNotSent: "File not sent yet",
    ocrStep2: "Step 2 of 2 · Text recognised",
    ocrRecognized:
      "Review the extracted text (you can edit it) and click the button below to run the risk check.",
    ocrCheckBtn: "Check screenshot text",
    checkedFromScreenshot: "Checked from screenshot:",
    ocrText: "Text from the screenshot",
    removeShot: "Remove screenshot",
  },
} as const;

function isMetaIntentResult(value: unknown): value is MetaIntentCheckResult {
  return (
    typeof value === "object" &&
    value !== null &&
    "metaIntent" in value &&
    "response" in value &&
    typeof (value as { response?: unknown }).response === "string"
  );
}

function fileToDataUrl(file: File) {
  const reader = new FileReader();
  const promise = new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.onabort = () => reject(new DOMException("Image read cancelled", "AbortError"));
    reader.readAsDataURL(file);
  });
  return {
    promise,
    abort() {
      if (reader.readyState === FileReader.LOADING) reader.abort();
    },
  };
}

function validateInput(value: string, hasOcr: boolean, lang: Lang): string | null {
  const v = value.trim();
  if (!v && !hasOcr) return t("check_input_required", lang);
  if (!hasOcr && v.length < MIN_INPUT_CHARS)
    return t("check_input_too_short", lang).replace("{min}", String(MIN_INPUT_CHARS));
  if (v.length > MAX_INPUT_CHARS)
    return t("check_input_too_long", lang).replace("{max}", String(MAX_INPUT_CHARS));
  return null;
}

/** What the hero checker keeps in tab memory (see `@/lib/check-memory`). */
export type CheckInputSnapshot = Omit<CheckMemory, "detailsOpen">;

export function CheckInput({
  defaultValue = "",
  initial,
  onResult,
  onSubmitStart,
  onSnapshot,
  onCleared,
  outcomeIdle,
  resultTool,
  children,
}: {
  defaultValue?: string;
  /** A check restored after Back: shown as it was, without scrolling. */
  initial?: CheckInputSnapshot | null;
  onResult?: (r: CheckResult | null) => void;
  /** A real check was sent (the input passed validation). */
  onSubmitStart?: () => void;
  /** The text, verdict or answer changed. */
  onSnapshot?: (snapshot: CheckInputSnapshot) => void;
  /** The visitor pressed "Clear". */
  onCleared?: () => void;
  /** Shown in the result column while it has nothing else to show. */
  outcomeIdle?: ReactNode;
  /** One more quiet action beside "Read aloud" (the breakdown toggle). */
  resultTool?: ReactNode;
  /** More result content under the short verdict (the full breakdown). */
  children?: ReactNode;
}) {
  const { lang } = useLang();
  const [value, setValue] = useState(initial?.value ?? defaultValue);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [imageName, setImageName] = useState<string | null>(null);
  const [imageSelection, setImageSelection] = useState<WebOcrSelection | null>(null);
  const [ocrText, setOcrText] = useState("");
  const [ocrPreviewOpen, setOcrPreviewOpen] = useState(false);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(initial?.result ?? null);
  const [checkedFromShot, setCheckedFromShot] = useState(initial?.checkedFromShot ?? false);
  const [metaResponse, setMetaResponse] = useState<string | null>(initial?.metaResponse ?? null);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);
  // A check restored after Back is shown as it was: no entry motion and no
  // scrolling, so the router's own scroll restoration stays exact.
  const [restored] = useState(() => initial ?? null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const resultPanelRef = useRef<HTMLDivElement>(null);
  const adviceRef = useRef<HTMLDivElement>(null);
  const urgentRef = useRef<HTMLDivElement>(null);
  const onSnapshotRef = useRef(onSnapshot);
  const [checkRevision] = useState(() => ({ value: 0 }));
  const [ocrLifecycle] = useState(() => createWebOcrLifecycle());
  const activeReadRef = useRef<{
    selection: WebOcrSelection;
    read: ReturnType<typeof fileToDataUrl>;
  } | null>(null);
  const checkFn = useServerFn(checkInput);
  const issueOcrTicketFn = useServerFn(issueOcrTicket);
  const ocrFn = useServerFn(ocrExtract);

  useEffect(() => {
    // StrictMode may set up again after cleanup on the same component instance.
    ocrLifecycle.activate();
    return () => {
      checkRevision.value++;
      ocrLifecycle.dispose();
      const pending = activeReadRef.current;
      activeReadRef.current = null;
      pending?.read.abort();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [checkRevision, ocrLifecycle]);

  useEffect(() => {
    setSpeaking(false);
    setSpeechNotice(null);
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [result, lang]);

  useEffect(() => {
    onSnapshotRef.current = onSnapshot;
  });

  useEffect(() => {
    onSnapshotRef.current?.({ value, result, metaResponse, checkedFromShot });
  }, [value, result, metaResponse, checkedFromShot]);

  // Bring the verdict, its first step and (for risky results) the urgent-steps
  // exit into view once, below the sticky header. While a check is running,
  // only recover a spinner that the wider desktop layout moved above the screen.
  useEffect(() => {
    if (!loading && !result && !metaResponse && !error) return;
    const showingRestored =
      restored !== null &&
      !loading &&
      !error &&
      result === restored.result &&
      metaResponse === restored.metaResponse;
    if (showingRestored) return;
    const frame = window.requestAnimationFrame(() => {
      const card = resultPanelRef.current;
      const cardBox = card?.getBoundingClientRect();
      // Nothing to align while the panel has no box (e.g. hidden mid-morph).
      if (!card || !cardBox?.height) return;
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop ?? 0;
      const header = document.querySelector(".vp-header");
      const visibleTop = Math.max(top, header?.getBoundingClientRect().bottom ?? 0);
      const cardTop = cardBox.top;
      if (loading && cardTop >= visibleTop) return;
      const offset = resultScrollOffset(
        cardTop,
        (urgentRef.current ?? adviceRef.current ?? card).getBoundingClientRect().bottom,
        visibleTop,
        top + (viewport?.height ?? window.innerHeight),
      );
      if (!offset) return;
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollBy({ top: offset, behavior: reduceMotion ? "instant" : "smooth" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loading, result, metaResponse, error, restored]);

  function stopSpeaking() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
  }

  function abortActiveRead() {
    const pending = activeReadRef.current;
    activeReadRef.current = null;
    pending?.read.abort();
  }

  // A verdict belongs to the submitted draft, never to its replacement.
  function invalidateCheck() {
    stopSpeaking();
    checkRevision.value++;
    setLoading(false);
    setResult(null);
    setCheckedFromShot(false);
    setMetaResponse(null);
    setError(null);
    onResult?.(null);
  }

  const validationMsg = useMemo(
    () => (touched ? validateInput(value, ocrPreviewOpen, lang) : null),
    [value, ocrPreviewOpen, touched, lang],
  );

  async function onPickFile(file: File | undefined) {
    // Cancelling the native chooser is not a new selection or new consent.
    if (!file) return;
    invalidateCheck();
    const selection = ocrLifecycle.startSelection();
    if (!selection) return;
    // Invalidate first: abort may synchronously settle an older FileReader.
    abortActiveRead();
    setError(null);
    setImageDataUrl(null);
    setImageName(null);
    setImageSelection(null);
    setOcrPreviewOpen(false);
    setOcrText("");
    setOcrLoading(false);
    if (file.size > MAX_IMAGE_BYTES) {
      setError(t("screenshot_too_large", lang));
      clearImage();
      return;
    }
    try {
      const read = fileToDataUrl(file);
      activeReadRef.current = { selection, read };
      const dataUrl = await read.promise;
      if (!ocrLifecycle.completeRead(selection)) return;
      setImageDataUrl(dataUrl);
      setImageName(file.name);
      setImageSelection(selection);
    } catch (e: unknown) {
      if (!ocrLifecycle.isCurrentSelection(selection)) return;
      console.error("screenshot staging failed", safeClientErrorReason(e));
      setError(t("ocr_failed", lang));
      clearImage();
    } finally {
      if (activeReadRef.current?.selection === selection) activeReadRef.current = null;
    }
  }

  async function requestOcrWithConsent() {
    if (!imageDataUrl || !imageSelection) return;
    // Claim the selection captured by this rendered button, never the latest
    // image through a stale handler. This lock is synchronous before any await.
    const attempt = ocrLifecycle.claimOcr(imageSelection);
    if (!attempt) return;
    setError(null);
    setOcrLoading(true);
    try {
      const imageDigest = await digestWebOcrImage(imageDataUrl);
      if (!ocrLifecycle.isCurrentAttempt(attempt)) return;
      const { ticket } = await issueOcrTicketFn({
        data: { imageDigest, lang, externalProviderConsent: true },
      });
      if (!ocrLifecycle.isCurrentAttempt(attempt)) return;
      // Keep this ticket for the captured selection. Never automatically mint
      // another after an uncertain issuer/OCR response or retry the image.
      const { text } = await ocrFn({
        data: {
          image: imageDataUrl,
          lang,
          externalProviderConsent: true,
          operationTicket: ticket,
        },
      });
      if (!ocrLifecycle.isCurrentAttempt(attempt)) return;
      if (text && text.trim()) {
        setOcrText(text.trim());
        setOcrPreviewOpen(true);
      } else {
        setError(t("ocr_failed", lang));
        clearImage();
      }
    } catch (e: unknown) {
      if (!ocrLifecycle.isCurrentAttempt(attempt)) return;
      console.error("ocr extraction failed", safeClientErrorReason(e));
      const msg = (e as { message?: string })?.message ?? "";
      if (msg.includes("rate_limited") || msg.includes("429")) setError(t("rate_limited", lang));
      else setError(t("ocr_failed", lang));
      clearImage();
    } finally {
      if (ocrLifecycle.finishAttempt(attempt)) setOcrLoading(false);
    }
  }

  function clearImage() {
    ocrLifecycle.clear();
    abortActiveRead();
    setImageDataUrl(null);
    setImageName(null);
    setImageSelection(null);
    setOcrText("");
    setOcrPreviewOpen(false);
    setOcrLoading(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function run() {
    setTouched(true);
    const vmsg = validateInput(value, ocrPreviewOpen, lang);
    if (vmsg) {
      setError(vmsg);
      return;
    }
    if (loading) return;
    const submittedRevision = checkRevision.value;
    setLoading(true);
    setError(null);
    setResult(null);
    setMetaResponse(null);
    onResult?.(null);
    onSubmitStart?.();
    const checkedImageSelection = ocrPreviewOpen ? imageSelection : null;
    try {
      const input = (
        ocrPreviewOpen
          ? value.trim()
            ? value.trim() + "\n\n" + ocrText.trim()
            : ocrText.trim()
          : value.trim()
      ).slice(0, MAX_INPUT_CHARS);
      const r = await checkFn({ data: { input, lang } });
      if (checkedImageSelection && !ocrLifecycle.isCurrentSelection(checkedImageSelection)) {
        return;
      }
      if (submittedRevision !== checkRevision.value) return;
      if (isMetaIntentResult(r)) {
        setMetaResponse(r.response);
        onResult?.(null);
        if (checkedImageSelection && ocrLifecycle.isCurrentSelection(checkedImageSelection)) {
          clearImage();
        }
        return;
      }
      const current: CheckResult = {
        ...(r as CheckResult),
        reportedBankSms: reportedBankSms(input),
      };
      setCheckedFromShot(Boolean(checkedImageSelection));
      setResult(current);
      onResult?.(current);
      if (checkedImageSelection && ocrLifecycle.isCurrentSelection(checkedImageSelection)) {
        clearImage();
      }
    } catch (e: unknown) {
      if (checkedImageSelection && !ocrLifecycle.isCurrentSelection(checkedImageSelection)) {
        return;
      }
      if (submittedRevision !== checkRevision.value) return;
      console.error("check failed", safeClientErrorReason(e));
      setError(safeCheckErrorMessage(e, lang));
    } finally {
      if (submittedRevision === checkRevision.value) setLoading(false);
    }
  }

  const charCount = value.trim().length;

  const copy = SIGNAL_COPY[lang];
  const verdictTitle: readonly string[] = result ? copy.verdict[result.level] : [];
  const showUrgentAction =
    result?.level === "high_risk" || result?.level === "suspicious" || result?.level === "unknown";
  const mappedReasons = result
    ? result.reasons.slice(0, 2).map((reason) => REASON_LABELS[reason][lang])
    : [];
  // "No clear signs" is already the whole safe verdict; do not repeat it.
  const resultReasons =
    mappedReasons.length > 0 || result?.level === "safe" ? mappedReasons : [copy.noReasons];
  const nextAction = result ? resultSteps(result, lang)[0] : "";
  const displayScore = result && result.level !== "unknown" ? displayRiskScore(result.score) : null;
  const scoreText =
    displayScore === null ? null : copy.scoreLabel.replace("{score}", String(displayScore));
  const hasContentToClear =
    value.length > 0 ||
    result !== null ||
    error !== null ||
    metaResponse !== null ||
    imageDataUrl !== null ||
    ocrPreviewOpen;
  const replaceValue = (next: string) => {
    invalidateCheck();
    setValue(next);
  };
  const editOcrText = (next: string) => {
    invalidateCheck();
    setOcrText(next);
  };
  const removeImage = () => {
    invalidateCheck();
    clearImage();
  };
  const clearAll = () => {
    invalidateCheck();
    clearImage();
    setValue("");
    setTouched(false);
    onCleared?.();
    // The Clear button disappears with the content; keep the visitor in the field.
    window.requestAnimationFrame(() => textareaRef.current?.focus());
  };
  const outcomeIdleNow = !(loading || ocrLoading || result || error || metaResponse);
  const toggleSpeak = () => {
    if (!result) return;
    const unavailableMsg = {
      ru: "Озвучивание недоступно в этом браузере.",
      uz: "Bu brauzerda ovoz chiqarib o‘qish ishlamaydi.",
      en: "Read aloud is unavailable in this browser.",
    }[lang];
    if (
      typeof window === "undefined" ||
      !("speechSynthesis" in window) ||
      typeof SpeechSynthesisUtterance === "undefined"
    ) {
      setSpeechNotice(unavailableMsg);
      return;
    }
    if (speaking) {
      stopSpeaking();
      return;
    }
    setSpeechNotice(null);
    const parts = [
      ...verdictTitle,
      scoreText ?? "",
      ...resultReasons,
      result.explanation ?? "",
      `${copy.next}: ${nextAction}`,
    ].filter(Boolean);
    const utter = new SpeechSynthesisUtterance(parts.join(". "));
    utter.lang = { ru: "ru-RU", uz: "uz-UZ", en: "en-US" }[lang];
    utter.rate = 0.92;
    utter.onend = () => setSpeaking(false);
    utter.onerror = (event) => {
      setSpeaking(false);
      if (event.error !== "canceled" && event.error !== "interrupted") {
        setSpeechNotice(unavailableMsg);
      }
    };
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utter);
    setSpeaking(true);
  };

  return (
    <>
      <div className="check-compose">
        <div className="check-field">
          <label>
            <span className="sr-only">{copy.inputLabel}</span>
            <textarea
              ref={textareaRef}
              value={value}
              onChange={(event) => replaceValue(event.target.value)}
              onBlur={() => setTouched(true)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") void run();
              }}
              placeholder={copy.placeholder}
              rows={5}
              maxLength={MAX_INPUT_CHARS}
              aria-invalid={!!validationMsg}
            />
          </label>
          <div className="check-field-bar">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(event) => void onPickFile(event.target.files?.[0])}
            />
            <div className="check-field-bar-actions">
              <button
                className="upload-button"
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={ocrLoading}
              >
                <UploadSimple weight="bold" aria-hidden="true" />
                {ocrLoading ? copy.reading : copy.attach}
              </button>
              {hasContentToClear && (
                <button
                  className="clear-button"
                  type="button"
                  onClick={clearAll}
                  disabled={ocrLoading}
                >
                  <X weight="bold" aria-hidden="true" />
                  {copy.clear}
                </button>
              )}
            </div>
            <span className="field-counter">
              {charCount} / {MAX_INPUT_CHARS}
            </span>
          </div>
        </div>

        <div className="signal-examples" role="group" aria-label={copy.examplesLabel}>
          <span aria-hidden="true">{copy.examplesLabel}:</span>
          {copy.examples.map((example) => (
            <button type="button" key={example.label} onClick={() => replaceValue(example.sample)}>
              {example.label}
            </button>
          ))}
        </div>

        {imageDataUrl && !ocrPreviewOpen && (
          <div className="signal-ocr-preview vp-ocr-card">
            <div className="vp-ocr-top">
              <img src={imageDataUrl} alt="" className="vp-ocr-thumb" />
              <div className="vp-ocr-meta">
                <span className="vp-ocr-step">{copy.ocrStep1}</span>
                <strong className="vp-ocr-name">{imageName || copy.screenshot}</strong>
                <span className="vp-ocr-status">{copy.ocrNotSent}</span>
              </div>
            </div>
            <p className="vp-ocr-warning">{t("screenshot_warning", lang)}</p>
            <div className="checker-actions vp-ocr-actions">
              <button
                type="button"
                className="check-button vp-submit"
                onClick={() => void requestOcrWithConsent()}
                disabled={ocrLoading}
              >
                <span className="vp-pill-dot vp-pill-dot--arrow" aria-hidden="true">
                  <SignalArrowRight weight="bold" />
                </span>
                {ocrLoading ? t("ocr_recognizing", lang) : t("ocr_consent_send", lang)}
              </button>
              <button
                type="button"
                className="upload-button vp-ocr-cancel"
                onClick={clearImage}
                disabled={ocrLoading}
              >
                <X weight="bold" aria-hidden="true" />
                {t("ocr_cancel", lang)}
              </button>
            </div>
          </div>
        )}

        {ocrPreviewOpen && (
          <div className="signal-ocr-preview vp-ocr-card vp-ocr-card--ready">
            <div className="vp-ocr-top">
              {imageDataUrl && <img src={imageDataUrl} alt="" className="vp-ocr-thumb" />}
              <div className="vp-ocr-meta">
                <span className="vp-ocr-step vp-ocr-step--ok">
                  <SignalCheckCircle weight="fill" aria-hidden="true" />
                  {copy.ocrStep2}
                </span>
                <strong className="vp-ocr-name">{imageName || copy.screenshot}</strong>
              </div>
              <button
                type="button"
                className="vp-ocr-remove"
                onClick={removeImage}
                disabled={loading}
              >
                <Trash weight="bold" aria-hidden="true" />
                <span>{copy.removeShot}</span>
              </button>
            </div>
            <textarea
              className="vp-ocr-textarea"
              value={ocrText}
              onChange={(event) => editOcrText(event.target.value)}
              rows={4}
              aria-label={copy.ocrText}
            />
            <p className="vp-ocr-hint">{copy.ocrRecognized}</p>
          </div>
        )}

        {!(imageDataUrl && !ocrPreviewOpen && !value.trim()) && (
          <button
            className="check-button vp-submit"
            type="button"
            onClick={() => void run()}
            // Stays clickable when empty: run() explains what to paste instead
            // of showing a greyed-out button that looks broken.
            disabled={loading || ocrLoading}
          >
            <span className="vp-pill-dot vp-pill-dot--arrow" aria-hidden="true">
              <SignalArrowRight weight="bold" />
            </span>
            {loading
              ? copy.checking
              : ocrPreviewOpen && !value.trim()
                ? copy.ocrCheckBtn
                : copy.check}
          </button>
        )}
      </div>

      <div className="check-outcome">
        <div
          ref={resultPanelRef}
          className={`result-panel ${
            loading || ocrLoading
              ? "result-loading"
              : result
                ? `result-result${result === restored?.result ? " result-instant" : ""}`
                : error
                  ? "result-error"
                  : "result-idle"
          }`}
          aria-live="polite"
        >
          {loading || ocrLoading ? (
            <>
              <div className="vp-verdict vp-verdict--loading">
                <div className="vp-verdict-top">
                  <span className="vp-verdict-label">
                    {ocrLoading ? copy.screenshot : copy.resultLabel}
                  </span>
                </div>
                <p className="vp-verdict-title">
                  {ocrLoading ? copy.loadingOcr : copy.loadingTitle}
                </p>
                <span className="vp-ruler" aria-hidden="true" />
              </div>
              {/* Holds the findings' place in the wide layout while they load. */}
              <div className="vp-outcome-wait">
                <p>{copy.loadingSub}</p>
                <span aria-hidden="true" />
                <span aria-hidden="true" />
                <span aria-hidden="true" />
              </div>
            </>
          ) : result ? (
            <>
              <div className={`vp-verdict vp-verdict--${result.level}`}>
                <div className="vp-verdict-top">
                  <span className="vp-verdict-label">{copy.resultLabel}</span>
                  {scoreText && <span className="vp-verdict-score">{scoreText}</span>}
                </div>
                <h3 className="vp-verdict-title">
                  {verdictTitle.map((line) => (
                    <span key={line}>{line}. </span>
                  ))}
                </h3>
                {displayScore !== null && (
                  <span
                    className="vp-ruler"
                    style={{ "--vp-score": `${displayScore}%` } as CSSProperties}
                    aria-hidden="true"
                  />
                )}
              </div>
              {checkedFromShot && result.display && (
                <p className="vp-checked-snippet">
                  <span>{copy.checkedFromScreenshot}</span>{" "}
                  <strong>
                    «
                    {result.display.length > 96
                      ? `${result.display.slice(0, 95).trim()}…`
                      : result.display}
                    »
                  </strong>
                </p>
              )}
              {resultReasons.length > 0 && (
                <div className="vp-findings">
                  <h4 className="vp-outcome-label">{t("why_title", lang)}</h4>
                  <ol>
                    {resultReasons.map((reason, index) => (
                      <li key={reason}>
                        <span aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                        {reason}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              <div className="vp-next" ref={adviceRef}>
                <h4 className="vp-outcome-label">
                  <Check weight="bold" aria-hidden="true" />
                  {copy.next}
                </h4>
                <p>{nextAction}</p>
              </div>
              {showUrgentAction && (
                <div className="vp-result-urgent" ref={urgentRef}>
                  <Pill to="/emergency" tone="outline">
                    {copy.urgentAction}
                  </Pill>
                </div>
              )}
            </>
          ) : error ? (
            <div className="idle-state signal-error-state">
              <WarningCircle weight="fill" />
              {error}
            </div>
          ) : metaResponse ? (
            <div className="idle-state">
              <SignalSparkle />
              {metaResponse}
            </div>
          ) : null}
        </div>
        {result && !loading && (
          <div className={`vp-result-tools${result === restored?.result ? " result-instant" : ""}`}>
            <button type="button" onClick={toggleSpeak} aria-pressed={speaking}>
              {speaking ? (
                <Stop weight="fill" aria-hidden="true" />
              ) : (
                <SpeakerHigh weight="bold" aria-hidden="true" />
              )}
              {speaking ? copy.stopReading : copy.readAloud}
            </button>
            {resultTool}
          </div>
        )}
        {speechNotice && (
          <p className="vp-report-speak-note" role="status" aria-live="polite">
            {speechNotice}
          </p>
        )}
        {outcomeIdleNow && outcomeIdle}
        {children}
      </div>
    </>
  );
}
