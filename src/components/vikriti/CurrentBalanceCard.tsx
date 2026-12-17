"use client";

import Link from "next/link";
import { Activity, AlertTriangle, CalendarCheck, RefreshCw } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { DoshaScores, DoshaType } from "@/lib/ayurveda/types";
import {
    MIN_CHECKINS_FOR_VERDICT,
    describeBalance,
    type CheckinKind,
    type CurrentBalance,
} from "@/lib/ayurveda/vikriti/vikritiCheckin";
import type { CheckinsStatus } from "@/hooks/useVikritiCheckins";

const DOSHA_STYLES: Record<DoshaType, { label: string; text: string; bar: string }> = {
    vata: { label: "Vata", text: "text-blue-600", bar: "bg-blue-400" },
    pitta: { label: "Pitta", text: "text-orange-600", bar: "bg-orange-400" },
    kapha: { label: "Kapha", text: "text-green-600", bar: "bg-green-400" },
};
const DOSHA_ORDER: DoshaType[] = ["vata", "pitta", "kapha"];
const DISCLAIMER = "Wellness self-check, not a diagnosis.";

type CurrentBalanceCardProps = {
    status: CheckinsStatus;
    balance: CurrentBalance;
    /** False when the comparison uses an even 33/33/33 split */
    hasPrakriti: boolean;
    /** Link to the Prakriti questionnaire, if that page is enabled */
    prakritiHref: string | null;
    onCheckIn: (kind: CheckinKind) => void;
    onRetry: () => void;
};

/** "Current balance" (Vikriti) card for the top of Health Sync. */
export function CurrentBalanceCard({ status, balance, hasPrakriti, prakritiHref, onCheckIn, onRetry }: CurrentBalanceCardProps) {
    return (
        <Card className="border-teal-100 shadow-sm overflow-hidden">
            <CardHeader className="bg-teal-50/50 pb-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="flex items-center gap-2 text-teal-800">
                        <Activity className="h-5 w-5" />
                        Current balance
                    </CardTitle>
                    {status === "ready" && balance.status === "ready" && balance.outdated && (
                        <Badge variant="outline" className="border-amber-200 bg-amber-50 text-amber-700">
                            Outdated
                        </Badge>
                    )}
                </div>
                <CardDescription>How you&apos;ve been lately (Vikriti), compared with your nature.</CardDescription>
            </CardHeader>

            <CardContent className="pt-6 space-y-5">
                <CardBody
                    status={status}
                    balance={balance}
                    hasPrakriti={hasPrakriti}
                    prakritiHref={prakritiHref}
                    onCheckIn={onCheckIn}
                    onRetry={onRetry}
                />
                <p className="text-xs text-slate-400">{DISCLAIMER}</p>
            </CardContent>
        </Card>
    );
}

function CardBody({ status, balance, hasPrakriti, prakritiHref, onCheckIn, onRetry }: CurrentBalanceCardProps) {
    if (status === "loading") {
        return <p className="text-sm text-slate-500">Loading your check-ins...</p>;
    }

    if (status === "unavailable") {
        return (
            <p className="text-sm text-slate-600">
                Check-ins aren&apos;t available yet. We&apos;re still setting this up, so please try again later.
            </p>
        );
    }

    if (status === "error") {
        return (
            <div className="space-y-3">
                <p className="text-sm text-slate-600">We couldn&apos;t load your check-ins right now.</p>
                <Button variant="outline" className="min-h-11" onClick={onRetry}>
                    <RefreshCw className="mr-2 h-4 w-4" /> Try again
                </Button>
            </div>
        );
    }

    if (balance.status === "no-checkins") {
        return (
            <div className="space-y-4">
                <p className="text-sm text-slate-600">
                    A short weekly check-in (under a minute) shows how your digestion, energy, mood and sleep
                    compare with your natural balance.
                </p>
                <CheckInButtons onCheckIn={onCheckIn} />
            </div>
        );
    }

    return (
        <div className="space-y-5">
            {balance.reminderDue && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>It&apos;s been over a week since your last check-in. A quick one keeps this up to date.</span>
                </div>
            )}

            {balance.status === "too-few-checkins" ? (
                <p className="text-sm text-slate-600">
                    Thanks for checking in. We need at least {MIN_CHECKINS_FOR_VERDICT} check-ins in two weeks before
                    showing your balance ({balance.checkinCount} so far).
                </p>
            ) : (
                <>
                    <BalanceBars now={balance.scores} nature={balance.baseline} />
                    <p className="font-medium text-slate-800">{describeBalance(balance.raisedDosha)}</p>
                    {balance.outdated && (
                        <p className="text-sm text-amber-700">This is from more than 14 days ago. Check in to refresh it.</p>
                    )}
                    {!hasPrakriti && (
                        <p className="text-xs text-slate-500">
                            Compared with an even balance, because your Prakriti isn&apos;t saved yet.
                            {prakritiHref && (
                                <>
                                    {" "}
                                    <Link href={prakritiHref} className="text-teal-700 underline underline-offset-2">
                                        Discover your Prakriti
                                    </Link>
                                </>
                            )}
                        </p>
                    )}
                </>
            )}

            <p className="flex items-center gap-1.5 text-xs text-slate-500">
                <CalendarCheck className="h-3.5 w-3.5 shrink-0" />
                Last updated {formatDaysAgo(balance.daysSinceLast)} · based on {balance.checkinCount} check-in
                {balance.checkinCount === 1 ? "" : "s"}
            </p>

            <CheckInButtons onCheckIn={onCheckIn} />
        </div>
    );
}

function BalanceBars({ now, nature }: { now: DoshaScores; nature: DoshaScores }) {
    return (
        <div className="space-y-3" role="list" aria-label="Current balance compared with your nature">
            {DOSHA_ORDER.map((dosha) => (
                <div key={dosha} role="listitem" className="space-y-1">
                    <div className="flex items-center justify-between text-sm">
                        <span className={`font-medium ${DOSHA_STYLES[dosha].text}`}>{DOSHA_STYLES[dosha].label}</span>
                        <span className="text-xs text-slate-500">
                            Now {now[dosha]}% · Your nature {nature[dosha]}%
                        </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div className={`h-full ${DOSHA_STYLES[dosha].bar}`} style={{ width: `${now[dosha]}%` }} />
                    </div>
                    <div className="h-1 rounded-full bg-slate-100 overflow-hidden">
                        <div className="h-full bg-slate-300" style={{ width: `${nature[dosha]}%` }} />
                    </div>
                </div>
            ))}
            <p className="text-xs text-slate-400">Thick bar: now · thin bar: your nature</p>
        </div>
    );
}

function CheckInButtons({ onCheckIn }: { onCheckIn: (kind: CheckinKind) => void }) {
    return (
        <div className="flex flex-col gap-2 sm:flex-row">
            <Button className="min-h-11 bg-teal-600 hover:bg-teal-700 text-white" onClick={() => onCheckIn("weekly")}>
                Weekly check-in
            </Button>
            <Button
                variant="outline"
                className="min-h-11 border-teal-200 text-teal-700 hover:bg-teal-50"
                onClick={() => onCheckIn("daily")}
            >
                Quick daily check-in
            </Button>
        </div>
    );
}

function formatDaysAgo(days: number): string {
    if (days === 0) return "today";
    if (days === 1) return "1 day ago";
    return `${days} days ago`;
}
