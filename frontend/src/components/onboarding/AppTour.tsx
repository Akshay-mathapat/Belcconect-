"use client";

import React from "react";
import { useOnboardingTour } from "./OnboardingContext";
import { TourOverlay } from "./TourOverlay";
import { TourCard } from "./TourCard";
import { WelcomeModal } from "./WelcomeModal";
import { SkipConfirmationModal } from "./SkipConfirmationModal";

function TourContent() {
  const { currentStep, isOpen, isFinishedScreen } = useOnboardingTour();

  return (
    <>
      <WelcomeModal />
      <TourOverlay currentStep={currentStep} isOpen={isOpen} isFinishedScreen={isFinishedScreen} />
      <TourCard />
      <SkipConfirmationModal />
    </>
  );
}

export function AppTour() {
  return <TourContent />;
}

export function CustomerTour() {
  return <AppTour />;
}

export function ProviderTour() {
  return <AppTour />;
}
