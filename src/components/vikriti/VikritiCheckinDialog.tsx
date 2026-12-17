"use client";

import { useState } from "react";
import { CheckCircle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
    getCheckinQuestions,
    hasStressHint,
    type CheckinAnswers,
    type CheckinKind,
    type CheckinWearableSummary,
} from "@/lib/ayurveda/vikriti/vikritiCheckin";

const STRESS_QUESTION = "Your heart data hints at a more stressful week than usual. Does that sound right?";
const STRESS_OPTIONS = ["Yes, it's been stressful", "No, not really"];

type VikritiCheckinDialogProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    kind: CheckinKind;
    hasWearable: boolean;
    wearableSummary: CheckinWearableSummary | null;
    saving: boolean;
    onSubmit: (answers: CheckinAnswers, wearableSummary: CheckinWearableSummary | null) => void;
};

/**
 * Weekly (6–7 questions) or daily (digestion + mood) check-in, one question
 * at a time. If the wearable shows a stress hint, the user is asked to
 * confirm it at the end; it only counts if they say yes.
 */
export function VikritiCheckinDialog(props: VikritiCheckinDialogProps) {
    return (
        <Dialog open={props.open} onOpenChange={props.onOpenChange}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto">
                {/* Remount on open so every check-in starts fresh */}
                {props.open && <CheckinSteps {...props} />}
            </DialogContent>
        </Dialog>
    );
}

function CheckinSteps({ kind, hasWearable, wearableSummary, saving, onSubmit }: VikritiCheckinDialogProps) {
    const questions = getCheckinQuestions(kind, hasWearable);
    const askStress = hasStressHint(wearableSummary);
    const totalSteps = questions.length + (askStress ? 1 : 0);

    const [step, setStep] = useState(0);
    const [answers, setAnswers] = useState<CheckinAnswers>({});
    const [stressConfirmed, setStressConfirmed] = useState<boolean | undefined>(undefined);

    const isStressStep = askStress && step === questions.length;
    const currentQuestion = isStressStep ? null : questions[step];
    const answeredAll = questions.every((q) => answers[q.id] != null) && (!askStress || stressConfirmed != null);
    const isLastStep = step === totalSteps - 1;

    const goNext = () => setStep((s) => Math.min(s + 1, totalSteps - 1));

    const choose = (index: number) => {
        if (isStressStep) {
            setStressConfirmed(index === 0);
        } else if (currentQuestion) {
            setAnswers((prev) => ({ ...prev, [currentQuestion.id]: index }));
        }
        if (!isLastStep) goNext();
    };

    const submit = () => {
        const summary = wearableSummary
            ? { ...wearableSummary, ...(askStress ? { stressConfirmed } : {}) }
            : null;
        onSubmit(answers, summary);
    };

    const heading = isStressStep ? STRESS_QUESTION : currentQuestion?.question ?? "";
    const options = isStressStep ? STRESS_OPTIONS : currentQuestion?.options ?? [];
    const selectedIndex = isStressStep
        ? stressConfirmed == null ? undefined : stressConfirmed ? 0 : 1
        : currentQuestion ? answers[currentQuestion.id] : undefined;

    return (
        <>
            <DialogHeader>
                <DialogTitle>{kind === "daily" ? "Quick daily check-in" : "Weekly check-in"}</DialogTitle>
                <DialogDescription>
                    {kind === "daily" ? "How have you been today?" : "Think about the past week."}
                </DialogDescription>
            </DialogHeader>

            <div className="space-y-2">
                <div className="flex justify-between text-xs text-slate-500">
                    <span>Question {step + 1} of {totalSteps}</span>
                </div>
                <Progress value={((step + 1) / totalSteps) * 100} className="h-1.5" />
            </div>

            <div className="space-y-3">
                <p id="vikriti-checkin-question" className="font-semibold text-slate-900 leading-snug">
                    {heading}
                </p>
                <div role="radiogroup" aria-labelledby="vikriti-checkin-question" className="grid grid-cols-1 gap-2">
                    {options.map((option, index) => {
                        const selected = selectedIndex === index;
                        return (
                            <button
                                key={option}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                onClick={() => choose(index)}
                                className={`flex min-h-11 items-center gap-3 rounded-xl border-2 px-4 py-3 text-left text-sm transition-all ${
                                    selected
                                        ? "border-teal-500 bg-teal-50 text-teal-900 font-medium"
                                        : "border-slate-200 bg-white text-slate-700 hover:border-teal-200 hover:bg-teal-50/40"
                                }`}
                            >
                                <span className="flex-1">{option}</span>
                                {selected && <CheckCircle className="size-5 shrink-0 text-teal-500" aria-hidden="true" />}
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                <Button
                    variant="ghost"
                    className="min-h-11"
                    onClick={() => setStep((s) => Math.max(0, s - 1))}
                    disabled={step === 0 || saving}
                >
                    Previous
                </Button>
                {isLastStep && (
                    <Button
                        className="min-h-11 bg-teal-600 hover:bg-teal-700 text-white"
                        onClick={submit}
                        disabled={!answeredAll || saving}
                    >
                        {saving ? "Saving..." : "Save check-in"}
                    </Button>
                )}
            </div>

            <p className="text-xs text-slate-400">Wellness self-check, not a diagnosis.</p>
        </>
    );
}
