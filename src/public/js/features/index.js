/**
 * Feature registry. To add a new section to Studly, create a module that
 * exports { id, path, label, icon, load?, count?, mount, commands? } and add
 * it here — navigation, routing and the command palette pick it up.
 */

import dashboard from "../views/dashboard.js";
import homework from "./homework.js";
import exams from "./exams.js";
import subjects from "./subjects.js";
import worksheets from "./worksheets.js";
import habits from "./habits.js";
import study from "./study.js";
import projects from "./projects.js";
import friends from "./friends.js";

export const features = [dashboard, homework, exams, study, projects, friends, subjects, worksheets, habits];

export const navGroups = [
    { label: null, items: [dashboard] },
    { label: "Plan", items: [homework, exams, study, projects, habits] },
    { label: "Library", items: [subjects, worksheets] },
    { label: "People", items: [friends] },
];

export function findFeature(path) {
    return features.find((f) => f.path === path) || dashboard;
}
