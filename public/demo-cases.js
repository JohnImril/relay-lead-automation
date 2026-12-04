export function createDemoBatch() {
  const batch = crypto.randomUUID();
  const normal = {
    name: "Demo Avery",
    email: "avery@example.com",
    source: "website",
    message: "Please share pricing for the demo service.",
    scenario: "success",
  };
  const cases = [
    ["Normal lead", normal, "normal", 202],
    [
      "Urgent lead",
      {
        ...normal,
        name: "Demo Morgan",
        email: "morgan@example.com",
        source: "referral",
        message: "Urgent: automate our API intake ASAP.",
      },
      "urgent",
      202,
    ],
    ["Duplicate", normal, "normal", 200],
    ["Invalid input", { ...normal, email: "not-an-email" }, "invalid", 400],
    [
      "Temporary notification error",
      {
        ...normal,
        name: "Demo Taylor",
        email: "taylor@example.com",
        source: "campaign",
        message: "Please automate a synthetic follow-up.",
        scenario: "retry",
      },
      "retry",
      202,
    ],
    [
      "Permanent notification error",
      {
        ...normal,
        name: "Demo Casey",
        email: "casey@example.com",
        source: "webhook",
        message: "I need help with a demo support request.",
        scenario: "failure",
      },
      "failure",
      202,
    ],
  ];
  return { batch, cases };
}
