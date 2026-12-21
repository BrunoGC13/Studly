import { Router } from "express";
import { validate } from "../middleware/validate.middleware";
import { resConstructor } from "../util/res.constructor";
import { authenticateToken } from "../middleware/auth.middleware";
import { getAuthenticatedUserId } from "../util/auth.util";
import FriendService from "../services/friend.service";
import {
    BrowseUsersSchema,
    FriendRemoveSchema,
    FriendRequestIdSchema,
    FriendRequestSchema,
    FriendRespondSchema
} from "../schemas/friend.schem";

const router = Router();

/** Browse every user (id and name only), with search and paging. */
router.post("/users", authenticateToken, async (req, res) => {
    const { body } = BrowseUsersSchema.parse({ body: req.body ?? {} });
    const result = await FriendService.browse(getAuthenticatedUserId(req), body.search, body.page);

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved users", 200, { data: result })
    );
});

/** Your friends plus incoming and outgoing requests. */
router.post("/get", authenticateToken, async (req, res) => {
    const result = await FriendService.overview(getAuthenticatedUserId(req));

    return res.status(200).json(
        resConstructor(req, false, true, "Retrieved friends", 200, { data: result })
    );
});

/** Sends a request; the target gets an email and has to accept. */
router.post("/request", authenticateToken, validate(FriendRequestSchema), async (req, res) => {
    const result = await FriendService.request(getAuthenticatedUserId(req), req.body.userId);
    const msg = result.relation === "friends" ? `You're now friends with ${result.user.name}!` : "Friend request sent!";

    return res.status(201).json(
        resConstructor(req, false, true, msg, 201, { data: result })
    );
});

router.put("/respond", authenticateToken, validate(FriendRespondSchema), async (req, res) => {
    const result = await FriendService.respond(getAuthenticatedUserId(req), req.body.requestId, req.body.accept);

    return res.status(200).json(
        resConstructor(req, false, true, req.body.accept ? "Friend request accepted!" : "Friend request declined", 200, { data: result })
    );
});

/** Withdraws a request you sent. */
router.delete("/cancel", authenticateToken, validate(FriendRequestIdSchema), async (req, res) => {
    await FriendService.cancel(getAuthenticatedUserId(req), req.body.requestId);

    return res.status(200).json(
        resConstructor(req, false, true, "Friend request withdrawn", 200)
    );
});

router.delete("/remove", authenticateToken, validate(FriendRemoveSchema), async (req, res) => {
    await FriendService.remove(getAuthenticatedUserId(req), req.body.userId);

    return res.status(200).json(
        resConstructor(req, false, true, "Removed friend", 200)
    );
});

export default router;
