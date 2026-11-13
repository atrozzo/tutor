"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { getAnthropic } from "@/lib/ai/client";
import { requireUser } from "@/lib/auth/dal";
import { fieldErrors } from "@/lib/auth/validation";
import { loadEnv } from "@/lib/env";
import { addCatalogueTopics } from "@/lib/curriculum";
import { getSubject } from "@/lib/subjects";
import {
  addTopic,
  deleteTopic,
  getTopic,
  mergeWithNext,
  moveTopic,
  publishTopics,
  runGeneration,
  startGeneration,
  TopicError,
  TopicInputSchema,
  topicInputFromForm,
  updateTopic,
} from "@/lib/topics/service";

const Id = z.coerce.number().int().positive();

export type TopicFormState = { errors?: Record<string, string>; message?: string; ok?: boolean };

/** Start the AI topic breakdown in the background (the page shows progress). */
export async function generateTopicsAction(form: FormData): Promise<void> {
  await requireUser("parent");
  const subjectId = Id.parse(form.get("subjectId"));
  if (!getSubject(db(), subjectId)) return;
  if (startGeneration(db(), subjectId)) {
    const model = loadEnv().TUTOR_MODEL;
    after(() => runGeneration(db(), subjectId, { client: getAnthropic, model }));
  }
  refresh();
}

export async function publishTopicsAction(form: FormData): Promise<void> {
  await requireUser("parent");
  publishTopics(db(), Id.parse(form.get("subjectId")));
  refresh();
}

/** Move up/down, merge with next, or delete, from the buttons on each topic. */
export async function topicCommandAction(form: FormData): Promise<void> {
  await requireUser("parent");
  const id = Id.parse(form.get("id"));
  const command = z.enum(["up", "down", "merge", "delete"]).parse(form.get("command"));
  try {
    if (command === "up" || command === "down") moveTopic(db(), id, command);
    else if (command === "merge") mergeWithNext(db(), id);
    else deleteTopic(db(), id);
  } catch (err) {
    if (!(err instanceof TopicError)) throw err;
  }
  refresh();
}

export async function updateTopicAction(_prev: TopicFormState, form: FormData): Promise<TopicFormState> {
  await requireUser("parent");
  const id = Id.safeParse(form.get("id"));
  if (!id.success || !getTopic(db(), id.data)) return { message: "Topic not found." };
  const parsed = TopicInputSchema.safeParse(topicInputFromForm(form));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  updateTopic(db(), id.data, parsed.data);
  refresh();
  return { ok: true };
}

export async function addTopicAction(_prev: TopicFormState, form: FormData): Promise<TopicFormState> {
  await requireUser("parent");
  const subjectId = Id.safeParse(form.get("subjectId"));
  if (!subjectId.success || !getSubject(db(), subjectId.data)) return { message: "Subject not found." };
  const parsed = TopicInputSchema.safeParse(topicInputFromForm(form));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  addTopic(db(), subjectId.data, parsed.data);
  refresh();
  return { ok: true };
}

/** Add the ticked topics from the curriculum catalogue as drafts (the parent then reviews and publishes them). */
export async function addCatalogueTopicsAction(form: FormData): Promise<void> {
  await requireUser("parent");
  const subject = getSubject(db(), Id.parse(form.get("subjectId")));
  if (!subject) return;
  const ids = form.getAll("topic").map(String).filter((id) => /^[a-z0-9-]{1,80}$/.test(id));
  addCatalogueTopics(db(), subject, ids);
  refresh();
}
