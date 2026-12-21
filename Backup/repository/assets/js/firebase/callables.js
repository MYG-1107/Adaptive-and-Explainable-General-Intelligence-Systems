import { httpsCallable } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-functions.js";
import { firebaseFunctions } from "./config.js";

const call = (name) => httpsCallable(firebaseFunctions, name);

export async function bootstrapFirstAdmin() {
  return (await call("bootstrapFirstAdmin")({})).data;
}

export async function inviteReviewer(payload) {
  return (await call("adminCreateReviewer")(payload)).data;
}

export async function assignReviewers(payload) {
  return (await call("assignReviewers")(payload)).data;
}

export async function submitReviewerReview(payload) {
  return (await call("submitReviewerReview")(payload)).data;
}

export async function recordEditorialDecision(payload) {
  return (await call("recordEditorialDecision")(payload)).data;
}
