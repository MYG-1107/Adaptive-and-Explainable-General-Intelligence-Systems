import { supabase, isSupabaseConfigured } from "./config.js";
import { signIn, signOut, signUpAuthor, requestPasswordReset, getCurrentProfile } from "./auth.js";
import { initAuthorDashboard } from "./author.js";
import { initReviewerDashboard } from "./reviewer.js";
import { initAdminDashboard } from "./admin.js";

const byId = (id) => document.getElementById(id);
const message = (node, text, kind = "") => {
  if (!node) return;
  node.textContent = text;
  node.className = `status-message ${kind}`.trim();
};
const show = (node, visible) => node?.classList.toggle("hidden", !visible);

function selectRegistrationTab(type) {
  document.querySelectorAll("[data-auth-tab]").forEach((button) => {
    const active = button.dataset.authTab === type;
    button.setAttribute("aria-selected", String(active));
  });
  show(byId("author-signup-form"), type === "author");
  show(byId("editorial-signup-form"), type === "editorial");
}

function showDashboard(profile, user) {
  show(byId("auth-area"), false);
  show(byId("dashboard-area"), true);
  byId("dashboard-title").textContent = `Welcome, ${profile.full_name || user.email}`;
  byId("profile-summary").textContent = user.email;
  byId("role-indicator").textContent = profile.role.replaceAll("_", " ");
  const approval = byId("approval-notice");
  const role = profile.role;
  ["author-dashboard", "reviewer-dashboard", "admin-dashboard"].forEach((id) => show(byId(id), false));

  if (role === "author") {
    show(byId("author-dashboard"), true);
    initAuthorDashboard({ user, profile });
  } else if (role === "reviewer") {
    show(byId("reviewer-dashboard"), true);
    initReviewerDashboard({ user, profile });
  } else if (role === "admin") {
    show(byId("admin-dashboard"), true);
    initAdminDashboard({ user, profile });
  } else if (role === "editorial_applicant") {
    show(approval, true);
    approval.textContent = profile.approval_status === "rejected"
      ? "Your editorial application was not approved. Contact the editorial office if you need clarification."
      : "Your email is verified. Your Editorial Board application is awaiting review by the Editor-in-Chief.";
  } else if (role === "editorial_board") {
    show(approval, true);
    approval.textContent = "Your Editorial Board account is active. Thank you for supporting AEGIS.";
  }
}

async function boot() {
  if (!isSupabaseConfigured) show(byId("configuration-notice"), true);

  const params = new URLSearchParams(window.location.search);
  if (params.get("mode") === "editorial-apply") selectRegistrationTab("editorial");
  else selectRegistrationTab("author");

  document.querySelectorAll("[data-auth-tab]").forEach((button) => {
    button.addEventListener("click", () => selectRegistrationTab(button.dataset.authTab));
  });
  byId("show-reset")?.addEventListener("click", (event) => {
    event.preventDefault();
    show(byId("reset-form"), true);
    byId("reset-email").focus();
  });

  byId("login-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    message(byId("portal-message"), "Signing in…");
    try {
      await signIn(byId("login-email").value.trim(), byId("login-password").value);
      const result = await getCurrentProfile();
      if (!result) throw new Error("Your profile could not be loaded. Contact the editorial office.");
      showDashboard(result.profile, result.user);
      message(byId("portal-message"), "");
    } catch (error) {
      message(byId("portal-message"), error.message || "Sign-in failed.", "error");
    } finally {
      button.disabled = false;
    }
  });

  byId("author-signup-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    message(byId("registration-message"), "Creating your account…");
    try {
      const password = byId("author-password").value;
      const confirmation = byId("author-password-confirm").value;
      if (password !== confirmation) {
        byId("author-password-confirm").focus();
        throw new Error("The passwords do not match. Enter the same password in both fields.");
      }
      await signUpAuthor({
        fullName: byId("author-name").value.trim(),
        affiliation: byId("author-affiliation").value.trim(),
        email: byId("author-email").value.trim(),
        password
      });
      form.reset();
      message(byId("registration-message"), "Account created. Check your email and verify your address before signing in.", "success");
    } catch (error) {
      message(byId("registration-message"), error.message || "Registration failed.", "error");
    } finally {
      button.disabled = false;
    }
  });

  byId("reset-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    message(byId("portal-message"), "Requesting a password-reset link…");
    try {
      await requestPasswordReset(byId("reset-email").value.trim());
      message(byId("portal-message"), "If the account exists, a password-reset email has been sent. Open the link in that email to choose a new password.", "success");
    } catch (error) {
      message(byId("portal-message"), error.message || "Unable to send reset email.", "error");
    } finally {
      button.disabled = false;
    }
  });

  byId("signout-button")?.addEventListener("click", async () => {
    try { await signOut(); window.location.reload(); }
    catch (error) { message(byId("portal-message"), error.message || "Sign-out failed.", "error"); }
  });

  if (params.get("mode") === "reset-password") {
    if (!isSupabaseConfigured) {
      message(byId("portal-message"), "Supabase is not configured. Password recovery is unavailable until the journal backend has been activated.", "error");
      return;
    }

    show(byId("auth-area"), false);
    const panel = document.createElement("section");
    panel.className = "panel";
    panel.setAttribute("aria-labelledby", "reset-password-title");

    const heading = document.createElement("h2");
    heading.id = "reset-password-title";
    heading.textContent = "Choose a new password";
    const intro = document.createElement("p");
    intro.className = "subtle";
    intro.textContent = "Use a new password of at least 10 characters. You will be asked to sign in after it is updated.";

    const form = document.createElement("form");
    form.className = "form-stack";
    const passwordField = document.createElement("div");
    passwordField.className = "field";
    const passwordLabel = document.createElement("label");
    passwordLabel.htmlFor = "recovery-password";
    passwordLabel.textContent = "New password (minimum 10 characters)";
    const passwordInput = document.createElement("input");
    passwordInput.id = "recovery-password";
    passwordInput.type = "password";
    passwordInput.minLength = 10;
    passwordInput.required = true;
    passwordInput.autocomplete = "new-password";

    const confirmField = document.createElement("div");
    confirmField.className = "field";
    const confirmLabel = document.createElement("label");
    confirmLabel.htmlFor = "recovery-password-confirm";
    confirmLabel.textContent = "Confirm new password";
    const confirmInput = document.createElement("input");
    confirmInput.id = "recovery-password-confirm";
    confirmInput.type = "password";
    confirmInput.minLength = 10;
    confirmInput.required = true;
    confirmInput.autocomplete = "new-password";

    const submit = document.createElement("button");
    submit.className = "button button-primary";
    submit.type = "submit";
    submit.textContent = "Update password";
    passwordField.append(passwordLabel, passwordInput);
    confirmField.append(confirmLabel, confirmInput);
    form.append(passwordField, confirmField, submit);
    panel.append(heading, intro, form);
    byId("dashboard-area").before(panel);

    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      if (!data.session) {
        throw new Error("This password-reset link has expired or has already been used. Request a new link and try again.");
      }
    } catch (error) {
      message(byId("portal-message"), error.message || "The password-reset link could not be verified.", "error");
      panel.remove();
      show(byId("auth-area"), true);
      return;
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (passwordInput.value !== confirmInput.value) {
        confirmInput.focus();
        message(byId("portal-message"), "The passwords do not match. Enter the same password in both fields.", "error");
        return;
      }
      submit.disabled = true;
      message(byId("portal-message"), "Updating your password…");
      try {
        const { error } = await supabase.auth.updateUser({ password: passwordInput.value });
        if (error) throw error;
        try { await signOut(); } catch { /* Password update has already succeeded. */ }
        panel.remove();
        show(byId("auth-area"), true);
        window.history.replaceState({}, "", "/portal/");
        message(byId("portal-message"), "Your password has been updated. Sign in with your new password.", "success");
      } catch (error) {
        message(byId("portal-message"), error.message || "Your password could not be updated. Request a new reset link and try again.", "error");
        submit.disabled = false;
      }
    });
    return;
  }

  if (params.get("mode") === "set-password") {
    if (!isSupabaseConfigured) {
      message(byId("portal-message"), "Supabase is not configured. Complete the project setup before using an invitation link.", "error");
      return;
    }
    show(byId("auth-area"), false);
    const panel = document.createElement("section");
    panel.className = "panel";
    panel.setAttribute("aria-labelledby", "invite-password-title");
    const heading = document.createElement("h2");
    heading.id = "invite-password-title";
    heading.textContent = "Set your reviewer password";
    const intro = document.createElement("p");
    intro.className = "subtle";
    intro.textContent = "Choose a private password to activate your reviewer account.";
    const form = document.createElement("form");
    form.className = "form-stack";
    const field = document.createElement("div");
    field.className = "field";
    const label = document.createElement("label");
    label.htmlFor = "invite-password";
    label.textContent = "New password (minimum 10 characters)";
    const input = document.createElement("input");
    input.id = "invite-password";
    input.type = "password";
    input.minLength = 10;
    input.required = true;
    input.autocomplete = "new-password";
    const confirmField = document.createElement("div");
    confirmField.className = "field";
    const confirmLabel = document.createElement("label");
    confirmLabel.htmlFor = "invite-password-confirm";
    confirmLabel.textContent = "Confirm new password";
    const confirmInput = document.createElement("input");
    confirmInput.id = "invite-password-confirm";
    confirmInput.type = "password";
    confirmInput.minLength = 10;
    confirmInput.required = true;
    confirmInput.autocomplete = "new-password";
    const button = document.createElement("button");
    button.className = "button button-primary";
    button.type = "submit";
    button.textContent = "Set password and continue";
    field.append(label, input);
    confirmField.append(confirmLabel, confirmInput);
    form.append(field, confirmField, button);
    panel.append(heading, intro, form);
    byId("dashboard-area").before(panel);
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      message(byId("portal-message"), "This invitation link is not active or has expired. Ask the journal administrator to send a new invitation.", "error");
      form.remove();
      return;
    }
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      button.disabled = true;
      try {
        if (input.value !== confirmInput.value) {
          confirmInput.focus();
          throw new Error("The passwords do not match. Enter the same password in both fields.");
        }
        const { error } = await supabase.auth.updateUser({ password: input.value });
        if (error) throw error;
        const result = await getCurrentProfile();
        panel.remove();
        if (result) showDashboard(result.profile, result.user);
        message(byId("portal-message"), "Your password has been set. Welcome to the AEGIS reviewer portal.", "success");
      } catch (error) {
        message(byId("portal-message"), error.message || "Password could not be set.", "error");
        button.disabled = false;
      }
    });
    return;
  }

  if (isSupabaseConfigured) {
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      try {
        const result = await getCurrentProfile();
        if (result) showDashboard(result.profile, result.user);
      } catch (error) {
        message(byId("portal-message"), `Unable to load your profile: ${error.message}`, "error");
      }
    }
  }
  if (params.get("verified") === "1") message(byId("portal-message"), "Email verification received. You can now sign in.", "success");
  if (params.get("invited") === "1") message(byId("portal-message"), "Invitation accepted. Set your password and sign in.", "success");
}

boot().catch((error) => message(byId("portal-message"), error.message || "Portal could not be initialised.", "error"));
