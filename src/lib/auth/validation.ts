import { z } from "zod";
import { SECRET_KINDS } from "@/db/schema";

/** UK secondary school years (Key Stage 3 and GCSE). */
export const SCHOOL_YEARS = ["Year 7", "Year 8", "Year 9", "Year 10", "Year 11"] as const;

const name = z
  .string()
  .trim()
  .min(1, "Enter a name")
  .max(40, "Use 40 characters or fewer");

export const PasswordSchema = z
  .string()
  .min(8, "Use at least 8 characters")
  .max(200, "Use 200 characters or fewer");

export const PinSchema = z.string().regex(/^\d{4,8}$/, "A PIN is 4 to 8 digits");

const StudentSchema = z
  .object({
    displayName: name,
    schoolYear: z.enum(SCHOOL_YEARS, { message: "Choose a school year" }),
    secretKind: z.enum(SECRET_KINDS),
    secret: z.string(),
  })
  .superRefine((s, ctx) => {
    const check = (s.secretKind === "pin" ? PinSchema : PasswordSchema).safeParse(s.secret);
    if (!check.success) {
      ctx.addIssue({ code: "custom", path: ["secret"], message: check.error.issues[0].message });
    }
  });

export const SetupSchema = z
  .object({
    parent: z.object({
      displayName: name,
      password: PasswordSchema,
      confirmPassword: z.string(),
    }),
    students: z.array(StudentSchema).length(2),
  })
  .superRefine((v, ctx) => {
    if (v.parent.password !== v.parent.confirmPassword) {
      ctx.addIssue({ code: "custom", path: ["parent", "confirmPassword"], message: "Passwords don't match" });
    }
    const names = [v.parent.displayName, ...v.students.map((s) => s.displayName)].map((n) =>
      n.toLowerCase(),
    );
    if (new Set(names).size !== names.length) {
      ctx.addIssue({ code: "custom", path: ["students"], message: "Each person needs a different name" });
    }
  });

export type SetupInput = z.infer<typeof SetupSchema>;

/** Turn the flat setup form into the nested shape SetupSchema expects. */
export function setupInputFromForm(form: FormData) {
  const get = (k: string) => String(form.get(k) ?? "");
  return {
    parent: {
      displayName: get("parent.displayName"),
      password: get("parent.password"),
      confirmPassword: get("parent.confirmPassword"),
    },
    students: [0, 1].map((i) => ({
      displayName: get(`students.${i}.displayName`),
      schoolYear: get(`students.${i}.schoolYear`),
      secretKind: get(`students.${i}.secretKind`),
      secret: get(`students.${i}.secret`),
    })),
  };
}

/** Flatten zod issues to { "students.0.secret": "message" } for the form. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".");
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}
