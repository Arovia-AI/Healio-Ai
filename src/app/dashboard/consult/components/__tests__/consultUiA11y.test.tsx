import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DisclaimerBanner } from "@/components/layout/DisclaimerBanner";
import { MessageBubble } from "../MessageBubble";
import { ChatWindow } from "../ChatWindow";
import ConsultPage from "../../page";
import type { ChatMessage, DiagnosticPreferences } from "../../hooks/useChat";

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn() }),
    useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/context/AuthContext", () => ({
    useAuth: () => ({
        user: { id: "user-ui-test", user_metadata: {} },
        loading: false,
        profile: { subscription_plan: "free", credits_balance: 5 },
    }),
}));

vi.mock("../../hooks/useChat", () => ({
    useChat: () => ({
        messages: [],
        isLoading: false,
        sendMessage: vi.fn(),
        resetChat: vi.fn(),
        startFollowUpFromDiagnosis: vi.fn(),
        resumeContext: null,
        isResumeMode: false,
        hasCompletedDiagnosis: false,
        diagnosticPreferences: {
            ayurvedicMode: true,
            showUncertainty: true,
            detailedExplanations: true,
        },
    }),
}));

vi.mock("../../hooks/useVoiceInput", () => ({
    useVoiceInput: () => ({
        isRecording: false,
        transcript: "",
        isSupported: false,
        startRecording: vi.fn(),
        stopRecording: vi.fn(),
        clearTranscript: vi.fn(),
    }),
}));

vi.mock("@/components/subscription/PlanSelectionModal", () => ({
    PlanSelectionModal: () => null,
}));

const defaultPrefs: DiagnosticPreferences = {
    ayurvedicMode: true,
    showUncertainty: true,
    detailedExplanations: true,
};

const sampleMessages: ChatMessage[] = [
    {
        id: "m1",
        role: "user",
        content: "i am dizzy",
        timestamp: new Date("2026-12-17T16:50:00Z"),
    },
    {
        id: "m2",
        role: "assistant",
        content: "How long have you felt dizzy?",
        timestamp: new Date("2026-12-17T16:50:05Z"),
    },
];

describe("Consult UI low-risk accessibility fixes", () => {
    it("uses accessible timestamp contrast (#6B6B6B instead of #9A9A9A) on MessageBubble", () => {
        const html = renderToStaticMarkup(
            <MessageBubble message={sampleMessages[0]} diagnosticPreferences={defaultPrefs} />
        );

        expect(html).toContain("text-[#6B6B6B]");
        expect(html).not.toContain("text-[#9A9A9A]");
    });

    it("adds aria-expanded to the DisclaimerBanner chevron toggle button", () => {
        const html = renderToStaticMarkup(<DisclaimerBanner />);

        expect(html).toContain('aria-label="Expand disclaimer"');
        expect(html).toContain('aria-expanded="false"');
    });

    it("renders an accessible <h1> in active ChatWindow when messages are present", () => {
        const html = renderToStaticMarkup(
            <ChatWindow
                messages={sampleMessages}
                isLoading={false}
                diagnosticPreferences={defaultPrefs}
            />
        );

        expect(html).toMatch(/<h1\b[^>]*>.*?<\/h1>/);
    });

    it("renders an <h1> in PersonaRequiredBanner when onboarding/persona is incomplete", () => {
        const html = renderToStaticMarkup(<ConsultPage />);

        expect(html).toContain("Build your health profile first");
        expect(html).toMatch(/<h1\b[^>]*>Build your health profile first<\/h1>/);
    });
});
