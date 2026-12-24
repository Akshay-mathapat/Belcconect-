"use client";

import Footer from "@/components/sections/Footer";
import { Search, MessageSquare, HelpCircle } from "lucide-react";
import { useState } from "react";
import Link from "next/link";
import { ContextualFeedbackBanner } from "@/components/feedback/ContextualFeedbackBanner";

export default function HelpPage() {
  const [search, setSearch] = useState("");

  const faqs = [
    {
      q: "How do I book a service?",
      a: "You can book a service by browsing our categories, selecting the required service, and choosing a suitable date and time slot.",
    },
    {
      q: "What if the professional doesn't show up?",
      a: "In the rare event of a no-show, you can cancel the request and choose another available professional or submit a support request.",
    },
    {
      q: "How can I cancel my booking?",
      a: "You can cancel your booking from the 'My Bookings' section in your account or from the booking tracking page with a clear cancellation reason.",
    },
    {
      q: "Are the professionals verified?",
      a: "We check each provider's government ID before they appear in search. Verified professionals display an ID-verified badge on their profile.",
    },
  ];

  const filteredFaqs = faqs.filter(
    (faq) =>
      faq.q.toLowerCase().includes(search.toLowerCase()) ||
      faq.a.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <main className="min-h-screen bg-muted/10 text-foreground flex flex-col">
      <div className="flex-1 pt-8 pb-24 px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-4xl">
          <div className="text-center mb-12">
            <h1 className="text-4xl font-extrabold tracking-tight mb-4">
              How can we help you?
            </h1>

            <p className="text-lg text-muted-foreground max-w-2xl mx-auto mb-8">
              Search for topics or browse our frequently asked questions below.
            </p>

            <div className="relative max-w-2xl mx-auto">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground" />

              <input
                type="text"
                placeholder="Search help articles..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-12 pr-4 py-4 rounded-2xl border border-border bg-card shadow-lg focus:outline-none focus:ring-2 focus:ring-primary transition-all text-sm"
              />
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-6 mb-16">
            <Link
              href="/support"
              className="rounded-2xl border border-border bg-card p-6 text-center hover:border-primary/50 hover:shadow-md transition-all block cursor-pointer min-h-[44px]"
            >
              <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4 text-primary">
                <HelpCircle className="h-6 w-6" />
              </div>

              <h3 className="font-semibold text-lg mb-2 text-foreground">
                Contact Support
              </h3>

              <p className="text-sm text-muted-foreground">
                Submit a support request about your account or booking.
              </p>
            </Link>

            <Link
              href="/feedback"
              className="rounded-2xl border border-border bg-card p-6 text-center hover:border-primary/50 hover:shadow-md transition-all block cursor-pointer min-h-[44px]"
            >
              <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4 text-primary">
                <MessageSquare className="h-6 w-6" />
              </div>

              <h3 className="font-semibold text-lg mb-2 text-foreground">
                Send Feedback
              </h3>

              <p className="text-sm text-muted-foreground">
                Share your experience, report an issue, or suggest a feature.
              </p>
            </Link>
          </div>

          <div>
            <h2 className="text-2xl font-bold mb-6 text-center">
              Frequently Asked Questions
            </h2>

            <div className="grid gap-4 max-w-3xl mx-auto">
              {filteredFaqs.map((faq, index) => (
                <div
                  key={index}
                  className="rounded-2xl border border-border bg-card p-6"
                >
                  <h3 className="font-semibold text-lg mb-2 text-foreground">
                    {faq.q}
                  </h3>

                  <p className="text-muted-foreground text-sm leading-relaxed">
                    {faq.a}
                  </p>
                </div>
              ))}

              {filteredFaqs.length === 0 && (
                <p className="text-center text-muted-foreground py-8">
                  No help articles found matching &ldquo;{search}&rdquo;.
                </p>
              )}
            </div>

            <div className="mt-8">
              <ContextualFeedbackBanner module="general" promptText="Was this help center useful? Share voluntary feedback to improve BelConnect." />
            </div>
          </div>
        </div>
      </div>

      <Footer />
    </main>
  );
}