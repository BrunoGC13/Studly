import { api } from "../core/api.js";
import { store } from "../core/store.js";
import { h, keyedList, mount, debounce, animateOut, append } from "../ui/dom.js";

/** Like el.append(), but skips null/false children instead of printing them. */
const put = (el, ...children) => append(el, children);
import { icon } from "../ui/icons.js";
import { confirmDialog, openModal } from "../ui/modal.js";
import { toast } from "../ui/toast.js";
import { pageHeader, emptyState, skeletonList, button, initials } from "../ui/components.js";
import { relativeDayAt } from "../util/date.js";

/*
 * Friends: your friends, requests (incoming and sent) and a directory of
 * every user to send requests to. A request has to be accepted by the other
 * person, who also gets an email about it.
 *
 * Email buttons link to "#/friends?request=<id>&action=accept|decline";
 * the request is then shown with a confirmation, nothing happens on its own.
 */

/* ---------- Data ---------- */

export async function loadFriends() {
    store.setStatus("friends", "loading");
    try {
        const data = await api.friends.overview();
        store.state.friendIncoming = data.incoming || [];
        store.state.friendOutgoing = data.outgoing || [];
        store.set("friends", data.friends || []);
        store.emit("friendIncoming");
        store.emit("friendOutgoing");
        store.setStatus("friends", "ready");
    } catch (err) {
        store.setStatus("friends", "error");
        toast.error(`Couldn't load friends: ${err.message}`);
    }
}

/** Friends sorted by name, for pickers elsewhere (project invites). */
export function friendList() {
    return [...store.get("friends")].sort((a, b) => a.name.localeCompare(b.name));
}

async function sendRequest(user) {
    const result = await api.friends.request(user.id);
    await loadFriends();
    if (result.relation === "friends") toast.success(`You're now friends with ${user.name}!`);
    else toast.success(`Friend request sent to ${user.name}`);
    return result;
}

async function respond(request, accept) {
    try {
        await api.friends.respond(request.id, accept);
        toast.success(accept ? `You're now friends with ${request.user.name}!` : `Declined ${request.user.name}'s request`);
    } catch (err) {
        toast.error(err.message);
    }
    await loadFriends();
}

async function cancelRequest(request) {
    try {
        await api.friends.cancel(request.id);
        toast.success(`Withdrew your request to ${request.user.name}`);
    } catch (err) {
        toast.error(err.message);
    }
    await loadFriends();
}

async function removeFriend(friend, el) {
    const ok = await confirmDialog({
        title: `Remove ${friend.name}?`,
        message: "You won't be friends anymore. Projects you share aren't affected.",
        confirmLabel: "Remove friend",
    });
    if (!ok) return;
    if (el) await animateOut(el);
    try {
        await api.friends.remove(friend.id);
        toast.success(`Removed ${friend.name}`);
    } catch (err) {
        toast.error(err.message);
    }
    await loadFriends();
}

/* ---------- Rows ---------- */

const personAvatar = (user) => h("span", { class: "avatar friend-avatar" }, initials(user.name));

function friendRow(friend) {
    return h(
        "div",
        { class: "row" },
        personAvatar(friend),
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, friend.name), friend.since && h("span", { class: "row-meta" }, `Friends since ${relativeDayAt(friend.since).toLowerCase()}`)),
        h(
            "div",
            { class: "row-actions" },
            h(
                "button",
                {
                    class: "icon-btn danger",
                    "aria-label": `Remove ${friend.name}`,
                    title: "Remove friend",
                    onClick: (e) => removeFriend(friend, e.currentTarget.closest(".row")),
                },
                icon("userMinus"),
            ),
        ),
    );
}

function incomingRow(request, highlight) {
    return h(
        "div",
        { class: ["row friend-request", highlight && "is-highlighted"], id: `request-${request.id}` },
        personAvatar(request.user),
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, request.user.name), h("span", { class: "row-meta" }, `Wants to be friends · ${relativeDayAt(request.createdAt)}`)),
        button("Decline", { size: "sm", onClick: () => respond(request, false) }),
        button("Accept", { size: "sm", variant: "primary", iconName: "check", onClick: () => respond(request, true) }),
    );
}

function outgoingRow(request) {
    return h(
        "div",
        { class: "row" },
        personAvatar(request.user),
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, request.user.name), h("span", { class: "row-meta" }, `Request sent ${relativeDayAt(request.createdAt).toLowerCase()} · waiting for an answer`)),
        button("Withdraw", { size: "sm", onClick: () => cancelRequest(request) }),
    );
}

/** Action for a user in the directory, depending on how you're related. */
function relationAction(user, rerender) {
    const busy = (btn, label) => {
        btn.disabled = true;
        mount(btn, h("span", { class: "spinner" }), label);
    };

    if (user.relation === "friends") return h("span", { class: "badge success" }, icon("check", { size: 11 }), "Friends");
    if (user.relation === "outgoing") return h("span", { class: "badge" }, icon("clock", { size: 11 }), "Request sent");
    if (user.relation === "incoming") {
        return button("Accept request", {
            size: "sm",
            variant: "primary",
            iconName: "check",
            onClick: async (e) => {
                busy(e.currentTarget, "Accepting…");
                await respond({ id: user.requestId, user }, true);
                user.relation = "friends";
                rerender();
            },
        });
    }
    return button("Add friend", {
        size: "sm",
        iconName: "userPlus",
        onClick: async (e) => {
            busy(e.currentTarget, "Sending…");
            try {
                const result = await sendRequest(user);
                user.relation = result.relation;
                user.requestId = result.id;
            } catch (err) {
                toast.error(err.message);
            }
            rerender();
        },
    });
}

/* ---------- Find people ---------- */

/** A directory row; re-renders itself when the relation changes. */
function userRow(user) {
    const row = h("div", { class: "row" }, personAvatar(user), h("div", { class: "row-main" }, h("span", { class: "row-title" }, user.name)));
    row.append(relationAction(user, () => row.replaceWith(userRow(user))));
    return row;
}

function mountDirectory(body) {
    let search = "";
    let page = 1;
    let users = [];
    let hasNext = false;
    let token = 0;

    const input = h("input", { class: "input", type: "search", placeholder: "Search by name…", "aria-label": "Search users", autocomplete: "off" });
    const list = h("div", { class: "list" });
    const more = h("div", { class: "gh-load-more" });

    const renderList = () => {
        if (!users.length) {
            mount(list, emptyState({ iconName: "users", title: search ? `Nobody called "${search}"` : "No other users yet", text: search ? "Check the spelling, or try part of the name." : null }));
        } else {
            mount(list, users.map(userRow));
        }
        mount(
            more,
            hasNext &&
                button("Load more", {
                    onClick: () => {
                        page++;
                        load(true);
                    },
                }),
        );
    };

    const load = async (append = false) => {
        const mine = ++token;
        if (!append) mount(list, skeletonList(5));
        try {
            const data = await api.friends.browse(search, page);
            if (mine !== token) return;
            users = append ? [...users, ...data.users] : data.users;
            hasNext = data.has_next;
            renderList();
        } catch (err) {
            if (mine !== token) return;
            if (append) page--;
            mount(list, emptyState({ iconName: "alert", title: "Couldn't load users", text: err.message, action: button("Try again", { iconName: "refresh", onClick: () => load() }) }));
        }
    };

    input.addEventListener(
        "input",
        debounce(() => {
            search = input.value.trim();
            page = 1;
            load();
        }, 250),
    );

    mount(body, h("div", { class: "toolbar" }, h("div", { class: "search-field friend-search" }, icon("search"), input)), h("div", { class: "card friend-card" }, list), more);
    load();
    requestAnimationFrame(() => input.focus());
}

/* ---------- Page ---------- */

/** Email link: show the request and ask what to do. */
async function handleEmailLink(params) {
    const id = Number(params.request);
    if (!id) return;
    history.replaceState(null, "", "#/friends?tab=requests");

    if (store.status("friends") !== "ready") await loadFriends();
    const request = store.get("friendIncoming").find((r) => r.id === id);
    if (!request) {
        const friend = store.get("friends").find((f) => f.friendshipId === id);
        if (friend) toast.info(`You're already friends with ${friend.name}.`);
        else toast.info("This friend request was withdrawn or already answered.");
        return;
    }

    const accept = params.action !== "decline";
    openModal({
        title: accept ? "Accept friend request?" : "Decline friend request?",
        body: h(
            "div",
            { class: "friend-confirm" },
            h("span", { class: "avatar friend-avatar" }, initials(request.user.name)),
            h("p", null, h("strong", null, request.user.name), accept ? " wants to be your friend. Friends can invite each other to projects." : " will be able to send you a new request in a week."),
        ),
        submitLabel: accept ? "Accept" : "Decline",
        tone: accept ? "primary" : "danger",
        onSubmit: () => respond(request, accept),
    });
}

function mountFriends(root, params = {}) {
    let tab = params.request
        ? "requests"
        : ["friends", "requests", "find"].includes(params.tab)
          ? params.tab
          : store.get("friendIncoming").length
            ? "requests"
            : "friends";
    const body = h("div");

    const tabs = h(
        "div",
        { class: "segmented", role: "tablist" },
        [
            ["friends", "Friends"],
            ["requests", "Requests"],
            ["find", "Find people"],
        ].map(([id, label]) =>
            h(
                "button",
                {
                    role: "tab",
                    dataset: { tab: id },
                    "aria-selected": String(id === tab),
                    onClick: () => {
                        tab = id;
                        history.replaceState(null, "", id === "friends" ? "#/friends" : `#/friends?tab=${id}`);
                        render();
                    },
                },
                label,
                h("span", { class: "tab-count" }),
            ),
        ),
    );

    put(root, 
        pageHeader({
            title: "Friends",
            description: "Add classmates as friends to invite them to your projects.",
            iconName: "users",
            actions: button("Find people", { variant: "primary", iconName: "userPlus", onClick: () => ((tab = "find"), history.replaceState(null, "", "#/friends?tab=find"), render()) }),
        }),
        h("div", { class: "toolbar" }, tabs),
        body,
    );

    const highlightId = Number(params.request) || null;
    const list = h("div", { class: "list" });

    function render() {
        tabs.querySelectorAll("button").forEach((b) => {
            b.setAttribute("aria-selected", String(b.dataset.tab === tab));
            const n = b.dataset.tab === "requests" ? store.get("friendIncoming").length : b.dataset.tab === "friends" ? store.get("friends").length : 0;
            b.querySelector(".tab-count").textContent = n ? String(n) : "";
        });

        if (tab === "find") {
            if (!body.querySelector(".friend-search")) mountDirectory(body);
            return;
        }

        const status = store.status("friends");
        if (status === "loading" || status === "idle") return mount(body, skeletonList(4));
        if (status === "error") return mount(body, emptyState({ iconName: "alert", title: "Couldn't load your friends", action: button("Try again", { iconName: "refresh", onClick: () => loadFriends() }) }));

        if (tab === "friends") {
            const friends = friendList();
            if (!friends.length) {
                list.__keys = null;
                return mount(
                    body,
                    emptyState({
                        iconName: "users",
                        title: "No friends yet",
                        text: "Find your classmates and send them a request. Once they accept, you can invite them to projects.",
                        action: button("Find people", { variant: "primary", iconName: "userPlus", onClick: () => ((tab = "find"), render()) }),
                    }),
                );
            }
            mount(body, h("div", { class: "card friend-card" }, list));
            return keyedList(list, friends, (f) => `f-${f.id}`, friendRow);
        }

        const incoming = store.get("friendIncoming");
        const outgoing = store.get("friendOutgoing");
        if (!incoming.length && !outgoing.length) {
            return mount(body, emptyState({ iconName: "mail", title: "No open requests", text: "Requests you get or send show up here until they're answered." }));
        }
        mount(
            body,
            incoming.length > 0 &&
                h(
                    "section",
                    { class: "section" },
                    h("div", { class: "section-head" }, h("h2", null, icon("mail", { size: 14 }), `Received (${incoming.length})`)),
                    h("div", { class: "list" }, incoming.map((r) => incomingRow(r, r.id === highlightId))),
                ),
            outgoing.length > 0 &&
                h(
                    "section",
                    { class: "section" },
                    h("div", { class: "section-head" }, h("h2", null, icon("clock", { size: 14 }), `Sent (${outgoing.length})`)),
                    h("div", { class: "list" }, outgoing.map(outgoingRow)),
                ),
        );
    }

    render();
    const unsubscribe = store.subscribe(["friends", "friendIncoming", "friendOutgoing"], () => tab !== "find" && render());

    // Fresh data each time the page is opened (requests may have arrived).
    loadFriends().then(() => handleEmailLink(params));

    return unsubscribe;
}

export default {
    id: "friends",
    path: "/friends",
    label: "Friends",
    icon: "users",
    load: loadFriends,
    count: () => store.get("friendIncoming").length || null,
    mount: mountFriends,
    commands: [{ label: "Find friends", icon: "userPlus", run: () => (location.hash = "#/friends?tab=find"), keywords: "friends people users add request" }],
};
