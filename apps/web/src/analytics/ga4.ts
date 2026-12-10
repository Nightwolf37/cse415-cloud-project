declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

const MEASUREMENT_ID = import.meta.env.VITE_GA4_MEASUREMENT_ID || "";
let initialized = false;

export function initAnalytics(): void {
  if (initialized || !MEASUREMENT_ID) {
    return;
  }
  initialized = true;

  // index.html loads gtag.js and defines window.gtag using `arguments`.
  // Fallback only if window.gtag was not already initialized in index.html.
  if (typeof window.gtag !== "function") {
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(MEASUREMENT_ID)}`;
    document.head.appendChild(script);

    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() {
      // gtag.js requires the native Arguments object in dataLayer, not an Array
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer!.push(arguments);
    };
    window.gtag("js", new Date());
    window.gtag("config", MEASUREMENT_ID);
  }
}

export function trackEvent(
  eventName:
    | "login"
    | "create_course"
    | "create_task"
    | "complete_task"
    | "upload_material",
  params?: Record<string, string | number | boolean>,
): void {
  if (!MEASUREMENT_ID || typeof window.gtag !== "function") {
    return;
  }
  window.gtag("event", eventName, params ?? {});
}

export function getMeasurementId(): string {
  return MEASUREMENT_ID;
}
