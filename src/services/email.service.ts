import nodemailer from "nodemailer";
import fs from "fs/promises";
import path from "path";
import logger from "../util/logger";
import { IUser } from "../types/user.types";

type TemplateVariables = Record<string, string>;

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

export class EmailService {
    private static transporter = nodemailer.createTransport({
        host: process.env.MAIL_HOST,
        port: Number(process.env.MAIL_PORT),
        secure: process.env.MAIL_SSL === "true",
        auth: {
            user: process.env.MAIL_USER,
            pass: process.env.MAIL_PASSWD,
        },
    });

    private static async getTemplate(
        templateName: string,
        variables: TemplateVariables = {},
    ): Promise<string> {
        const templatePath = path.join(
            __dirname,
            "../config/mailTemplates",
            `${templateName}.html`,
        );

        let template = await fs.readFile(templatePath, "utf-8");

        for (const [key, value] of Object.entries(variables)) {
            const placeholder = `{{${key}}}`;

            // split/join instead of replace(), so "$&" or "$'" in a value (e.g. a user name) stays literal.
            const replacement = escapeHtml(value);
            template = template.split(placeholder).join(replacement);
        }

        return template;
    }

    static async verifyConnection(): Promise<boolean> {
        try {
            await this.transporter.verify();
            logger.info("SMTP connection verified successfully");
            return true;
        } catch (error) {
            logger.error(
                { error },
                "SMTP connection verification failed",
            );
            return false;
        }
    }

    static async sendVerificationMail(
        target: IUser,
        verificationToken: string,
    ): Promise<void> {
        const verificationUrl = new URL(
            "/api/v1/user/verify",
            process.env.CLIENT_URL ?? "http://localhost:3000",
        );

        verificationUrl.searchParams.set(
            "token",
            verificationToken,
        );

        const html = await EmailService.getTemplate("verify", {
            verificationUrl: verificationUrl.toString(),
            verificationCode: verificationToken,
            year: new Date().getFullYear().toString(),
        });

        const message = {
            from: process.env.MAIL_FROM ?? "info@brunoglotz.com",
            to: target.email,
            subject: "Studly | Verify your email address",
            html,
        };

        try {
            const result = await EmailService.transporter.sendMail(message);

            logger.info(`Sent mail: ${result.messageId}`);
        } catch (error) {
            logger.error(
                { error, targetId: target.id },
                "Failed to send verification email",
            );

            throw error;
        }
    }

    /** Link into the web app (hash routes), e.g. appUrl("/friends", { request: "4" }). */
    private static appUrl(route: string, params: Record<string, string> = {}): string {
        const base = new URL("/", process.env.CLIENT_URL ?? "http://localhost:3000").toString();
        const query = new URLSearchParams(params).toString();
        return `${base}#${route}${query ? `?${query}` : ""}`;
    }

    /** User names end up in the subject line: keep them on one line. */
    private static oneLine(value: string): string {
        return value.replace(/[\r\n]+/g, " ").trim();
    }

    private static async send(to: string, subject: string, html: string, context: object): Promise<void> {
        try {
            const result = await EmailService.transporter.sendMail({
                from: process.env.MAIL_FROM ?? "info@brunoglotz.com",
                to,
                subject,
                html,
            });
            logger.info(`Sent mail: ${result.messageId}`);
        } catch (error) {
            logger.error({ error, ...context }, `Failed to send mail: ${subject}`);
            throw error;
        }
    }

    /**
     * Tells `target` that `requester` wants to be friends. The buttons open
     * the app, where the request is accepted or declined after logging in.
     */
    static async sendFriendRequestMail(
        target: Pick<IUser, "id" | "email">,
        requester: Pick<IUser, "id" | "name">,
        requestId: number,
    ): Promise<void> {
        const requestsUrl = EmailService.appUrl("/friends", { request: String(requestId) });
        const html = await EmailService.getTemplate("friend-request", {
            requesterName: requester.name,
            acceptUrl: EmailService.appUrl("/friends", { request: String(requestId), action: "accept" }),
            declineUrl: EmailService.appUrl("/friends", { request: String(requestId), action: "decline" }),
            requestsUrl,
            year: new Date().getFullYear().toString(),
        });

        await EmailService.send(
            target.email,
            `Studly | ${EmailService.oneLine(requester.name)} sent you a friend request`,
            html,
            { targetId: target.id, requestId },
        );
    }

    /** Tells `target` they were invited to a project. */
    static async sendProjectInviteMail(
        target: Pick<IUser, "id" | "email">,
        inviter: Pick<IUser, "id" | "name">,
        project: { id: number, name: string },
        inviteId: number,
    ): Promise<void> {
        const invitesUrl = EmailService.appUrl("/projects", { invite: String(inviteId) });
        const html = await EmailService.getTemplate("project-invite", {
            inviterName: inviter.name,
            projectName: project.name,
            acceptUrl: EmailService.appUrl("/projects", { invite: String(inviteId), action: "accept" }),
            declineUrl: EmailService.appUrl("/projects", { invite: String(inviteId), action: "decline" }),
            invitesUrl,
            year: new Date().getFullYear().toString(),
        });

        await EmailService.send(
            target.email,
            `Studly | ${EmailService.oneLine(inviter.name)} invited you to "${EmailService.oneLine(project.name)}"`,
            html,
            { targetId: target.id, inviteId },
        );
    }
}