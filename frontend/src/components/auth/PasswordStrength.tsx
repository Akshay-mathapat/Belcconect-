"use client";

import { memo } from "react";
import { Check } from "lucide-react";

interface PasswordStrengthProps {
  password?: string;
}

export const PasswordStrength = memo(function PasswordStrength({
  password = "",
}: PasswordStrengthProps) {
  const safePassword = password || "";
  const isTyping = safePassword.length > 0;

  const hasMinLength = safePassword.length >= 8;
  const hasUppercase = /[A-Z]/.test(safePassword);
  const hasNumber = /[0-9]/.test(safePassword);

  const passedChecksCount = [hasMinLength, hasUppercase, hasNumber].filter(Boolean).length;

  let strengthLabel = "Weak";
  let strengthColor = "bg-rose-500";
  let strengthWidth = "w-1/3";

  if (passedChecksCount === 2) {
    strengthLabel = "Medium";
    strengthColor = "bg-amber-500";
    strengthWidth = "w-2/3";
  } else if (passedChecksCount === 3) {
    strengthLabel = "Strong";
    strengthColor = "bg-emerald-500";
    strengthWidth = "w-full";
  }

  return (
    <div className="mt-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="h-1.5 flex-1 bg-muted rounded-full overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${
              isTyping ? `${strengthColor} ${strengthWidth}` : "bg-transparent w-0"
            }`}
          />
        </div>
        <span className="text-xs font-semibold text-muted-foreground min-w-[42px] text-right">
          {isTyping ? strengthLabel : ""}
        </span>
      </div>

      <div className="space-y-1.5 text-xs text-muted-foreground pt-0.5">
        <div className="flex items-center gap-2">
          <div
            className={`w-4 h-4 rounded-full flex items-center justify-center border transition-all duration-200 ${
              hasMinLength
                ? "bg-emerald-500 border-emerald-500 text-white shadow-sm"
                : "border-muted-foreground/40 bg-transparent"
            }`}
          >
            {hasMinLength && <Check className="w-2.5 h-2.5 stroke-[3.5]" />}
          </div>
          <span
            className={`transition-colors duration-200 ${
              hasMinLength
                ? "text-emerald-600 dark:text-emerald-400 font-semibold"
                : "text-muted-foreground"
            }`}
          >
            Minimum 8 characters
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div
            className={`w-4 h-4 rounded-full flex items-center justify-center border transition-all duration-200 ${
              hasUppercase
                ? "bg-emerald-500 border-emerald-500 text-white"
                : "border-muted-foreground/40 bg-transparent"
            }`}
          >
            {hasUppercase && <Check className="w-2.5 h-2.5 stroke-[3.5]" />}
          </div>
          <span
            className={`transition-colors duration-200 ${
              hasUppercase
                ? "text-emerald-600 dark:text-emerald-400 font-semibold"
                : "text-muted-foreground"
            }`}
          >
            One uppercase letter
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div
            className={`w-4 h-4 rounded-full flex items-center justify-center border transition-all duration-200 ${
              hasNumber
                ? "bg-emerald-500 border-emerald-500 text-white"
                : "border-muted-foreground/40 bg-transparent"
            }`}
          >
            {hasNumber && <Check className="w-2.5 h-2.5 stroke-[3.5]" />}
          </div>
          <span
            className={`transition-colors duration-200 ${
              hasNumber
                ? "text-emerald-600 dark:text-emerald-400 font-semibold"
                : "text-muted-foreground"
            }`}
          >
            One number
          </span>
        </div>
      </div>
    </div>
  );
});
