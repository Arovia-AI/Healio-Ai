"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, Leaf, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { PrakritiQuestionCard } from "@/components/prakriti/PrakritiQuestionCard";
import { usePrakritiProfile } from "@/hooks/usePrakritiProfile";
import { PHASE_CONFIG } from "@/lib/phaseConfig";
import { PRAKRITI_QUESTIONS, QUESTION_CATEGORIES, type PrakritiQuestion } from "@/lib/ayurveda/prakriti/prakritiQuestionnaire";
import { ONBOARDING_PRAKRITI_QUESTIONS } from "@/lib/ayurveda/prakriti/onboardingQuestions";
import { PRAKRITI_QUESTIONS_TOTAL, formatPrakritiType } from "@/lib/ayurveda/prakriti/ayurvedicProfile";

const ONBOARDING_IDS = new Set(ONBOARDING_PRAKRITI_QUESTIONS.map((q) => q.id));
// The 48 questions not asked during onboarding, grouped by category
const CATEGORY_ORDER = ["physical", "digestive", "mental", "sleep"] as const;
const REMAINING_BY_CATEGORY = CATEGORY_ORDER.map((category) => ({
    category,
    ...QUESTION_CATEGORIES[category],
    questions: PRAKRITI_QUESTIONS.filter((q) => q.category === category && !ONBOARDING_IDS.has(q.id)),
}));
const CORE_QUESTIONS = PRAKRITI_QUESTIONS.filter((q) => ONBOARDING_IDS.has(q.id));

function QuestionSection({
    title,
    description,
    questions,
    answers,
    onAnswer,
}: {
    title: string;
    description: string;
    questions: PrakritiQuestion[];
    answers: Record<string, number>;
    onAnswer: (questionId: string, optionIndex: number) => void;
}) {
    const answered = questions.filter((q) => answers[q.id] !== undefined).length;
    return (
        <Card>
            <CardHeader className="pb-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <CardTitle className="text-lg text-slate-900">{title}</CardTitle>
                    <span className="text-xs font-medium text-slate-500">{answered} of {questions.length} answered</span>
                </div>
                <CardDescription>{description}</CardDescription>
            </CardHeader>
            <CardContent className="divide-y divide-slate-100">
                {questions.map((question) => (
                    <div key={question.id} className="py-5 first:pt-2 last:pb-0">
                        <PrakritiQuestionCard
                            compact
                            question={question}
                            selectedIndex={answers[question.id]}
                            onSelect={(i) => onAnswer(question.id, i)}
                        />
                    </div>
                ))}
            </CardContent>
        </Card>
    );
}

export default function RefinePrakritiPage() {
    const router = useRouter();
    const { answers, profile, saveAnswer, status, loading, isSignedIn } = usePrakritiProfile();
    const enabled = PHASE_CONFIG.showPrakritiAssessment;

    // Phase 2 feature: send users back to the profile while the flag is off
    useEffect(() => {
        if (!enabled) router.replace("/dashboard/profile");
    }, [enabled, router]);

    if (!enabled) return null;

    const answeredCount = profile?.questionsAnswered ?? 0;
    const unansweredCore = CORE_QUESTIONS.filter((q) => answers[q.id] === undefined).length;

    return (
        <div className="space-y-6 max-w-3xl pb-10">
            <div className="space-y-2">
                <Link
                    href="/dashboard/profile"
                    className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-800 transition-colors"
                >
                    <ArrowLeft className="h-4 w-4" /> Back to profile
                </Link>
                <h1 className="text-2xl font-bold text-slate-900">Refine your Prakriti</h1>
                <p className="text-slate-500">
                    Answer for how you&apos;ve been most of your life, not just lately. Every answer is saved as you go, so you can stop and come back any time.
                </p>
            </div>

            {/* Summary */}
            <Card className="border-teal-100">
                <CardContent className="p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2 text-teal-800">
                            <Leaf className="h-5 w-5" />
                            <span className="font-semibold">
                                {profile ? formatPrakritiType(profile.type) : "No result yet"}
                            </span>
                        </div>
                        <span className="text-xs font-medium text-slate-500" aria-live="polite">
                            {status === "saving" && (<><Loader2 className="inline h-3.5 w-3.5 animate-spin" /> Saving…</>)}
                            {status === "saved" && (<><Check className="inline h-3.5 w-3.5 text-teal-600" /> Saved</>)}
                            {status === "error" && <span className="text-red-600">Not saved</span>}
                        </span>
                    </div>
                    <div className="space-y-1.5">
                        <p className="text-sm text-slate-600">Based on {answeredCount} of {PRAKRITI_QUESTIONS_TOTAL} questions</p>
                        <Progress value={(answeredCount / PRAKRITI_QUESTIONS_TOTAL) * 100} className="h-1.5 bg-slate-100" />
                    </div>
                    <p className="text-xs text-slate-400">Self-assessment for wellness guidance, not a diagnosis.</p>
                </CardContent>
            </Card>

            {!loading && !isSignedIn && (
                <Card>
                    <CardContent className="p-5 text-sm text-slate-600">
                        Please sign in to save your answers.
                    </CardContent>
                </Card>
            )}

            {/* The 12 onboarding questions, always listed so skipped ones can be answered and others changed */}
            <QuestionSection
                title="Core questions"
                description={unansweredCore > 0
                    ? "The 12 most telling questions from onboarding. Start here if you skipped them."
                    : "The 12 questions from onboarding. You can change any answer."}
                questions={CORE_QUESTIONS}
                answers={answers}
                onAnswer={saveAnswer}
            />

            {REMAINING_BY_CATEGORY.map((section) => (
                <QuestionSection
                    key={section.category}
                    title={section.name}
                    description={section.description}
                    questions={section.questions}
                    answers={answers}
                    onAnswer={saveAnswer}
                />
            ))}

            {/* Pinned to the bottom of the screen so the save state is visible wherever you are answering */}
            {isSignedIn && (
                <div className="sticky bottom-4 z-10">
                    <div className="flex flex-col gap-3 rounded-xl border border-teal-100 bg-white/95 p-3 shadow-lg backdrop-blur sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-sm text-slate-600" aria-live="polite">
                            {status === "saving" && (<><Loader2 className="mr-1 inline h-4 w-4 animate-spin text-teal-600" />Saving…</>)}
                            {status === "saved" && (<><Check className="mr-1 inline h-4 w-4 text-teal-600" />Saved</>)}
                            {status === "error" && <span className="text-red-600">Not saved, please try that answer again</span>}
                            {status === "idle" && "Answers save automatically"}
                            <span className="text-slate-400"> · {answeredCount} of {PRAKRITI_QUESTIONS_TOTAL} answered</span>
                        </p>
                        <Button
                            asChild={answeredCount > 0}
                            disabled={answeredCount === 0}
                            className="min-h-11 bg-teal-600 text-white hover:bg-teal-700"
                        >
                            {answeredCount > 0 ? (
                                <Link href="/dashboard/profile">
                                    See my result <ArrowRight className="ml-1 h-4 w-4" />
                                </Link>
                            ) : (
                                <span>See my result</span>
                            )}
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
}
