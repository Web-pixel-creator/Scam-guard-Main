import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { getGlobalStartContext } from "@tanstack/react-start";
import { noteHistoryAction } from "@/lib/check-memory";
import { routeTree } from "./routeTree.gen";

function getRequestCspNonce(): string | undefined {
  try {
    const context = getGlobalStartContext() as { nonce?: unknown } | undefined;
    return typeof context?.nonce === "string" && context.nonce.length > 0
      ? context.nonce
      : undefined;
  } catch {
    return undefined;
  }
}

export const getRouter = () => {
  const queryClient = new QueryClient();
  const cspNonce = getRequestCspNonce();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // `html { scroll-behavior: smooth }` is for in-page anchors; Back must show
    // the place at once instead of gliding there through the whole page.
    scrollRestorationBehavior: "instant",
    defaultPreloadStaleTime: 0,
    ssr: cspNonce ? { nonce: cspNonce } : undefined,
  });

  // The hero checker restores its last check only when the visitor comes back
  // through history (Back/Forward), never on a fresh visit.
  if (typeof window !== "undefined") {
    router.history.subscribe(({ action }) => noteHistoryAction(action.type));
  }

  return router;
};
