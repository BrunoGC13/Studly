import { Router } from "express";
import { validate } from "../middleware/validate.middleware";
import { resConstructor } from "../util/res.constructor";
import { authenticateToken } from "../middleware/auth.middleware";
import { getAuthenticatedUserId } from "../util/auth.util";
import { date } from "../middleware/date.middleware";
import { DateFromStringDate } from "../schemas/date.schem";
import {
    HabitCreationSchema,
    HabitEditSchema,
    HabitGetSchema,
    HabitRemovalSchema
} from "../schemas/habit.schem";
import HabitService from "../services/habit.service";

const router = Router();

router.post(
    "/create",
    authenticateToken,
    validate(DateFromStringDate),
    validate(HabitCreationSchema),
    async (req, res) => {
        const parsedDate = date(req.body.date, req);

        const result = await HabitService.create({
            name: req.body.name,
            date: parsedDate,
            userId: getAuthenticatedUserId(req)
        });

        return res.status(201).json(
            resConstructor(
                req,
                false,
                true,
                "Successfully created habit!",
                201,
                { data: result }
            )
        );
    }
);

router.put(
    "/edit",
    authenticateToken,
    validate(DateFromStringDate),
    validate(HabitEditSchema),
    async (req, res) => {
        const parsedDate = date(req.body.date, req);

        const result = await HabitService.edit({
            id: req.body.id,
            name: req.body.name,
            date: parsedDate,
            userId: getAuthenticatedUserId(req)
        });

        return res.status(201).json(
            resConstructor(
                req,
                false,
                true,
                "Successfully edited habit!",
                201,
                { data: result }
            )
        );
    }
);

router.delete(
    "/remove",
    authenticateToken,
    validate(HabitRemovalSchema),
    async (req, res) => {
        const result = await HabitService.remove({
            id: req.body.id,
            userId: getAuthenticatedUserId(req)
        });

        return res.status(201).json(
            resConstructor(
                req,
                false,
                true,
                "Successfully removed habit!",
                201,
                { data: result }
            )
        );
    }
);

router.post(
    "/get",
    authenticateToken,
    validate(HabitGetSchema),
    async (req, res) => {
        const result = await HabitService.get({
            id: req.body.id,
            userId: getAuthenticatedUserId(req)
        });

        return res.status(200).json(
            resConstructor(
                req,
                false,
                true,
                "Successfully got habit!",
                200,
                { data: result }
            )
        );
    }
);

export default router;