import React from "react";
import { CheckmarkIcon, CircleFilledIcon, CircleIcon, CriticalIcon, PendingIcon, RepairIcon, SuccessIcon, WarningIcon } from "@dynatrace/strato-icons";

/** Strato icons for the app's recurring marks, one place so every screen uses the same one. */
/** How far the platform confirmed an answer: confirmed, partly confirmed, confirmation pending. */
export const ConfIcon = ({ level }: { level: string }) =>
  level === "good" ? <SuccessIcon /> : level === "warn" ? <CheckmarkIcon /> : <PendingIcon />;
/** Severity in the Dynatrace Problems style: Critical/Major, Minor/Warning, Informational, not set. */
export const SevIcon = ({ shape }: { shape: "critical" | "warning" | "info" | "none" }) =>
  shape === "critical" ? <CriticalIcon /> : shape === "warning" ? <WarningIcon /> : shape === "info" ? <CircleFilledIcon /> : <CircleIcon />;
export const FixIcon = () => <RepairIcon />;
