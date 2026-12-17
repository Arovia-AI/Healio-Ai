"use client";

import { CheckCircle } from "lucide-react";
import type { PrakritiQuestion } from "@/lib/ayurveda/prakriti/prakritiQuestionnaire";

type PrakritiQuestionCardProps = {
    question: PrakritiQuestion;
    /** Index of the chosen option, if any */
    selectedIndex?: number;
    onSelect: (optionIndex: number) => void;
    /** Smaller heading for list layouts */
    compact?: boolean;
};

/**
 * One Prakriti question with three tappable options.
 * Option order (and so the stored index) follows the question bank.
 */
export function PrakritiQuestionCard({ question, selectedIndex, onSelect, compact = false }: PrakritiQuestionCardProps) {
    const headingId = `prakriti-q-${question.id}`;

    return (
        <div className="space-y-3">
            <div>
                <p id={headingId} className={`font-semibold text-slate-900 leading-snug ${compact ? "text-sm" : "text-base"}`}>
                    {question.question}
                </p>
                {question.subtext && (
                    <p className="text-xs text-slate-500 mt-0.5">{question.subtext}</p>
                )}
            </div>

            <div role="radiogroup" aria-labelledby={headingId} className="grid grid-cols-1 gap-2">
                {question.options.map((option, index) => {
                    const selected = selectedIndex === index;
                    return (
                        <button
                            key={option.text}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => onSelect(index)}
                            className={`flex min-h-11 items-center gap-3 rounded-xl border-2 px-4 py-3 text-left text-sm transition-all ${
                                selected
                                    ? "border-teal-500 bg-teal-50 text-teal-900 font-medium"
                                    : "border-slate-200 bg-white text-slate-700 hover:border-teal-200 hover:bg-teal-50/40"
                            }`}
                        >
                            <span className="flex-1">{option.text}</span>
                            {selected && <CheckCircle className="size-5 shrink-0 text-teal-500" aria-hidden="true" />}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}
