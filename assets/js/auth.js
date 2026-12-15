import { supabase, isSupabaseConfigured } from "./config.js";

const portalUrl = () => new URL("portal.html", window.location.href).toString();
const verificationRedirect = () => `${portalUrl()}?verified=1`;

export async function signIn(email, password) {
  if (!isSupabaseConfigured) throw new Error("Supabase is not configured yet. Add the project URL and anon key in assets/js/config.js.");
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function signUpAuthor({ email, password, fullName, affiliation }) {
  if (!isSupabaseConfigured) throw new Error("Supabase is not configured yet. Add the project URL and anon key in assets/js/config.js.");
  const { data, error } = await supabase.auth.signUp({
    email, password,
    options: {
      emailRedirectTo: verificationRedirect(),
      data: { full_name: fullName, affiliation, application_type: "author" }
    }
  });
  if (error) throw error;
  return data;
}

export async function signUpEditorialApplicant({ email, password, fullName, academicTitle, affiliation, country, orcid, specialization }) {
  if (!isSupabaseConfigured) throw new Error("Supabase is not configured yet. Add the project URL and anon key in assets/js/config.js.");
  const { data, error } = await supabase.auth.signUp({
    email, password,
    options: {
      emailRedirectTo: verificationRedirect(),
      data: {
        full_name: fullName,
        academic_title: academicTitle,
        affiliation,
        country,
        orcid,
        research_specialization: specialization,
        application_type: "editorial_applicant"
      }
    }
  });
  if (error) throw error;
  return data;
}

export async function requestPasswordReset(email) {
  if (!isSupabaseConfigured) throw new Error("Supabase is not configured yet.");
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${portalUrl()}?mode=reset-password`
  });
  if (error) throw error;
}

export async function getCurrentProfile() {
  if (!supabase) return null;
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError) throw userError;
  if (!user) return null;
  const { data, error } = await supabase.from("profiles")
    .select("id,email,full_name,academic_title,affiliation,country,orcid,research_specialization,expertise_keywords,role,approval_status")
    .eq("id", user.id).single();
  if (error) throw error;
  return { user, profile: data };
}

export async function signOut() {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}
