document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("editorial-application-form");
  if (!form) return;

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;

    const values = [...new FormData(form).entries()]
      .map(([label, value]) => `${label}: ${String(value).trim() || "Not supplied"}`);
    const subject = "AEGIS Journal | Editorial Board Application";
    const body = [
      "AEGIS EDITORIAL BOARD APPLICATION",
      "",
      ...values,
      "",
      "You may attach a CV or other supporting profile document if useful. The first three publication entries are required; publication entries four and five are optional.",
      "",
      "I understand this email will be reviewed by the AEGIS editorial office."
    ].join("\n");
    const status = document.getElementById("editorial-application-status");
    if (status) {
      status.textContent = "Opening your email application with the details in the requested order. The application is not submitted or stored until you review and send the email.";
    }
    window.location.href = `mailto:service@siteracademynorge.no?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  });
});
