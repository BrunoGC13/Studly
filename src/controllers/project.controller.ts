import { Router, Request } from "express";
import { validate } from "../middleware/validate.middleware";
import { resConstructor } from "../util/res.constructor";
import { authenticateToken } from "../middleware/auth.middleware";
import { getAuthenticatedUserId } from "../util/auth.util";
import { fileUpload, uploadedFiles, MAX_PDF_SIZE, MAX_PDFS_AT_ONCE } from "../middleware/upload.middleware";
import { ProjectFileInput } from "../types/project.types";
import ProjectService from "../services/project.service";
import GitHubService from "../services/github.service";
import { AppError } from "../util/app.error";
import { GitHubRepo } from "../types/github.types";
import {
    GitHubContentsSchema,
    GitHubIssueSchema,
    GitHubListSchema,
    GitHubRepoSchema,
    GitHubTreeSchema
} from "../schemas/github.schem";
import {
    ProjectCreationSchema,
    ProjectEditSchema,
    ProjectFileSchema,
    ProjectIdSchema,
    ProjectInviteIdSchema,
    ProjectInviteRespondSchema,
    ProjectInviteSchema,
    ProjectLinkAddSchema,
    ProjectLinkRemoveSchema
} from "../schemas/project.schem";

const router = Router();

// Any file type; same per-request count and per-file size as worksheets.
const uploadFiles = fileUpload({
    field: "files",
    maxFiles: MAX_PDFS_AT_ONCE,
    maxFileSize: MAX_PDF_SIZE,
    multiple: true
});

function getFiles(req: Request): ProjectFileInput[] {
    return uploadedFiles(req).map((file) => ({
        originalname: file.originalname,
        mimetype: file.mimetype,
        buffer: file.buffer
    }));
}

// create and edit accept JSON or multipart/form-data (to attach files in the
// "files" field). Their schemas are parsed here instead of with validate()
// to get the coerced values (ids and lists from multipart strings).

router.post("/create", authenticateToken, uploadFiles, async (req, res) => {
    const { body } = ProjectCreationSchema.parse({ body: req.body ?? {} });

    const result = await ProjectService.create({
        name: body.name,
        userId: getAuthenticatedUserId(req),
        team_mates: body.team_mates ?? [],
        description: body.description,
        github_link: body.github_link,
        due_to: body.due_to,
        files: getFiles(req)
    });

    return res.status(201).json(
        resConstructor(req, false, true, "Successfully created project!", 201, { data: result })
    );
});

router.put("/edit", authenticateToken, uploadFiles, async (req, res) => {
    const { body } = ProjectEditSchema.parse({ body: req.body ?? {} });

    const result = await ProjectService.edit({
        projectId: body.projectId,
        userId: getAuthenticatedUserId(req),
        name: body.name,
        description: body.description,
        github_link: body.github_link,
        due_to: body.due_to,
        team_mates: body.team_mates,
        removeFileIds: body.removeFileIds,
        files: getFiles(req)
    });

    return res.status(200).json(
        resConstructor(req, false, true, "Successfully edited project!", 200, { data: result })
    );
});

router.delete("/remove", authenticateToken, validate(ProjectIdSchema), async (req, res) => {
    await ProjectService.remove({
        projectId: req.body.projectId,
        userId: getAuthenticatedUserId(req)
    });

    return res.status(200).json(
        resConstructor(req, false, true, "Successfully deleted project!", 200)
    );
});

/** Every project you own or are a member of. */
router.post("/get", authenticateToken, async (req, res) => {
    const result = await ProjectService.get(getAuthenticatedUserId(req));

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved projects", 200, { data: result })
    );
});

/** One project. */
router.post("/details", authenticateToken, validate(ProjectIdSchema), async (req, res) => {
    const result = await ProjectService.getSpecific({
        projectId: req.body.projectId,
        userId: getAuthenticatedUserId(req)
    });

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved project", 200, { data: result })
    );
});

/** One attached file with its contents (base64). */
router.post("/file", authenticateToken, validate(ProjectFileSchema), async (req, res) => {
    const result = await ProjectService.retrieveFile({
        projectId: req.body.projectId,
        fileId: req.body.fileId,
        userId: getAuthenticatedUserId(req)
    });

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved file", 200, { data: result })
    );
});

/* ---------- Invites and membership ---------- */

/** Owner only: invites friends; each gets an email and has to accept. */
router.post("/invite", authenticateToken, validate(ProjectInviteSchema), async (req, res) => {
    const result = await ProjectService.invite({
        projectId: req.body.projectId,
        userId: getAuthenticatedUserId(req),
        inviteeIds: req.body.userIds
    });

    return res.status(201).json(
        resConstructor(req, false, true, "Invitations sent!", 201, { data: result })
    );
});

/** Invitations you received and haven't answered. */
router.post("/invites", authenticateToken, async (req, res) => {
    const result = await ProjectService.receivedInvites(getAuthenticatedUserId(req));

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved invitations", 200, { data: result })
    );
});

/** Accepting returns the project you joined. */
router.put("/invites/respond", authenticateToken, validate(ProjectInviteRespondSchema), async (req, res) => {
    const result = await ProjectService.respondInvite(getAuthenticatedUserId(req), req.body.inviteId, req.body.accept);

    return res.status(200).json(
        resConstructor(req, false, true, req.body.accept ? "Joined the project!" : "Invitation declined", 200, { data: result })
    );
});

/** Owner only: withdraws an invitation. */
router.delete("/invites/cancel", authenticateToken, validate(ProjectInviteIdSchema), async (req, res) => {
    const result = await ProjectService.cancelInvite(getAuthenticatedUserId(req), req.body.inviteId);

    return res.status(200).json(
        resConstructor(req, false, true, "Invitation withdrawn", 200, { data: result })
    );
});

/* ---------- Links to outside pages ---------- */

router.post("/links/add", authenticateToken, async (req, res) => {
    const { body } = ProjectLinkAddSchema.parse({ body: req.body ?? {} });
    const result = await ProjectService.addLink({ ...body, userId: getAuthenticatedUserId(req) });

    return res.status(201).json(
        resConstructor(req, false, true, "Added link", 201, { data: result })
    );
});

router.delete("/links/remove", authenticateToken, validate(ProjectLinkRemoveSchema), async (req, res) => {
    const result = await ProjectService.removeLink(req.body.projectId, req.body.linkId, getAuthenticatedUserId(req));

    return res.status(200).json(
        resConstructor(req, false, true, "Removed link", 200, { data: result })
    );
});

router.post("/leave", authenticateToken, validate(ProjectIdSchema), async (req, res) => {
    await ProjectService.leave(req.body.projectId, getAuthenticatedUserId(req));

    return res.status(200).json(
        resConstructor(req, false, true, "You left the project", 200)
    );
});

/* ---------- GitHub repo of the project (read-only) ---------- */

/** The project's repo, after checking the user can see the project. */
async function projectRepo(req: Request): Promise<GitHubRepo> {
    const project = await ProjectService.getSpecific({
        projectId: req.body.projectId,
        userId: getAuthenticatedUserId(req)
    });

    const repo = GitHubService.parseRepoLink(project.github_link);
    if (!repo) throw new AppError("This project has no GitHub repository link!", 404);
    return repo;
}

async function refOrDefault(repo: GitHubRepo, ref: string | undefined): Promise<string> {
    return ref ?? (await GitHubService.getRepo(repo)).default_branch;
}

/** Repo details, branches and open/closed counts of issues and PRs. */
router.post("/github/repo", authenticateToken, validate(GitHubRepoSchema), async (req, res) => {
    const result = await GitHubService.getRepo(await projectRepo(req));

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved repository", 200, { data: result })
    );
});

/** Every file and folder of a branch (default branch when ref is left out). */
router.post("/github/tree", authenticateToken, validate(GitHubTreeSchema), async (req, res) => {
    const repo = await projectRepo(req);
    const result = await GitHubService.getTree(repo, await refOrDefault(repo, req.body.ref));

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved files", 200, { data: result })
    );
});

/** A folder listing or one file's text. */
router.post("/github/contents", authenticateToken, async (req, res) => {
    const { body } = GitHubContentsSchema.parse({ body: req.body ?? {} });
    const repo = await projectRepo(req);
    const result = await GitHubService.getContents(repo, body.path, await refOrDefault(repo, body.ref));

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved contents", 200, { data: result })
    );
});

router.post("/github/issues", authenticateToken, async (req, res) => {
    const { body } = GitHubListSchema.parse({ body: req.body ?? {} });
    const result = await GitHubService.listIssues(await projectRepo(req), body.state, body.page);

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved issues", 200, { data: result })
    );
});

router.post("/github/pulls", authenticateToken, async (req, res) => {
    const { body } = GitHubListSchema.parse({ body: req.body ?? {} });
    const result = await GitHubService.listPulls(await projectRepo(req), body.state, body.page);

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved pull requests", 200, { data: result })
    );
});

/** One issue or pull request with comments (and changed files for PRs). */
router.post("/github/issue", authenticateToken, validate(GitHubIssueSchema), async (req, res) => {
    const result = await GitHubService.getIssue(await projectRepo(req), req.body.number);

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved issue", 200, { data: result })
    );
});

export default router;
