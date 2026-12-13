import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ROSTER_URL = "https://raw.githubusercontent.com/Vhagar56/Les-dragonni-re/main/data/members.json";
const GRACE_DAYS = 7;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type RosterMember = { tag?: string; name?: string };
type Roster = { updatedAt?: string; members?: RosterMember[] };

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

function normalizeTag(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim().toUpperCase();
  const tag = raw.startsWith("#") ? raw : `#${raw}`;
  return /^#[0289PYLQGRJCUV]{3,15}$/.test(tag) ? tag : null;
}

async function getRoster(): Promise<{ roster: Roster; tags: Map<string, RosterMember> }> {
  const response = await fetch(ROSTER_URL, {
    headers: { "Accept": "application/json", "Cache-Control": "no-cache" },
  });
  if (!response.ok) throw new Error("La liste officielle du clan est momentanément indisponible.");
  const roster = await response.json() as Roster;
  const updatedAt = roster.updatedAt ? Date.parse(roster.updatedAt) : NaN;
  if (!Number.isFinite(updatedAt) || Date.now() - updatedAt > 4 * 60 * 60 * 1000) {
    throw new Error("La synchronisation du clan est trop ancienne. Aucune décision automatique n'a été prise.");
  }
  if (!Array.isArray(roster.members)) throw new Error("La liste des membres du clan est invalide.");
  const tags = new Map<string, RosterMember>();
  for (const member of roster.members) {
    const tag = normalizeTag(member.tag);
    if (tag) tags.set(tag, member);
  }
  return { roster, tags };
}

async function register(userId: string, emailConfirmed: boolean, body: Record<string, unknown>) {
  if (!emailConfirmed) return json({ status: "email_unconfirmed", message: "Confirme d'abord ton adresse e-mail." }, 403);

  const nickname = typeof body.nickname === "string" ? body.nickname.trim() : "";
  const playerTag = normalizeTag(body.playerTag);
  if (nickname.length < 2 || nickname.length > 24) {
    return json({ status: "invalid_nickname", message: "Le pseudo doit contenir entre 2 et 24 caractères." }, 400);
  }
  if (!playerTag) {
    return json({ status: "invalid_tag", message: "Le tag Clash of Clans n'est pas valide." }, 400);
  }

  let tags: Map<string, RosterMember>;
  try {
    ({ tags } = await getRoster());
  } catch (error) {
    return json({ status: "roster_unavailable", message: error instanceof Error ? error.message : "Vérification indisponible." }, 503);
  }

  const { data: existing, error: existingError } = await admin
    .from("chat_access_requests")
    .select("status, manual_override")
    .eq("user_id", userId)
    .maybeSingle();
  if (existingError) return json({ status: "database_error", message: "Impossible de vérifier ta demande actuelle." }, 500);
  if (existing?.manual_override) {
    return json({
      status: "manual_review",
      message: "Une décision manuelle a déjà été prise pour ce compte. Contacte un administrateur du clan si tu souhaites la faire réexaminer.",
    }, 409);
  }

  // Un refus manuel bloque aussi le même tag présenté depuis un autre compte.
  const { data: refusedTag, error: refusedError } = await admin
    .from("chat_access_requests")
    .select("user_id")
    .eq("player_tag", playerTag)
    .eq("status", "refused")
    .maybeSingle();
  if (refusedError) return json({ status: "database_error", message: "Impossible de vérifier l'historique de ce tag." }, 500);
  if (refusedTag) {
    return json({
      status: "tag_refused",
      message: "Ce tag a déjà fait l'objet d'un refus manuel. Contacte un administrateur du clan pour demander un réexamen.",
    }, 409);
  }

  const { data: conflict, error: conflictError } = await admin
    .from("chat_access_requests")
    .select("user_id")
    .eq("player_tag", playerTag)
    .neq("status", "refused")
    .neq("user_id", userId)
    .maybeSingle();
  if (conflictError) return json({ status: "database_error", message: "Impossible de vérifier ce tag pour le moment." }, 500);
  if (conflict) return json({ status: "tag_already_used", message: "Ce tag est déjà associé à un autre compte." }, 409);

  const clanMember = tags.get(playerTag);
  const now = new Date().toISOString();
  const request = {
    user_id: userId,
    nickname: clanMember?.name?.trim().slice(0, 24) || nickname,
    player_tag: playerTag,
    status: clanMember ? "accepted" : "pending",
    manual_override: false,
    left_at: null,
    verified_at: clanMember ? now : null,
    updated_at: now,
  };

  const { error: saveError } = await admin
    .from("chat_access_requests")
    .upsert(request, { onConflict: "user_id" });
  if (saveError) return json({ status: "database_error", message: "La demande n'a pas pu être enregistrée." }, 500);

  if (clanMember) {
    const { error: memberError } = await admin
      .from("chat_members")
      .upsert({ user_id: userId }, { onConflict: "user_id" });
    if (memberError) return json({ status: "database_error", message: "Le tag est reconnu, mais l'activation du compte a échoué. Réessaie dans quelques instants." }, 500);
    if (clanMember.name?.trim()) {
      await admin.from("chat_profiles").insert(
        { user_id: userId, nickname: clanMember.name.trim().slice(0, 24) },
      );
    }
    return json({
      status: "accepted",
      nickname: clanMember.name || nickname,
      message: "Tag reconnu ! Ton accès membre est activé.",
    });
  }

  return json({
    status: "pending",
    message: "Ton tag n'apparaît pas encore dans la liste du clan. Ta demande est enregistrée pour vérification.",
  }, 202);
}

async function reconcile() {
  let tags: Map<string, RosterMember>;
  try {
    ({ tags } = await getRoster());
  } catch (error) {
    return json({ status: "roster_unavailable", message: error instanceof Error ? error.message : "Synchronisation indisponible." }, 503);
  }

  const { data: requests, error } = await admin
    .from("chat_access_requests")
    .select("user_id, nickname, player_tag, status, manual_override, left_at")
    .in("status", ["accepted", "pending"]);
  if (error) return json({ status: "database_error", message: "Impossible de charger les demandes." }, 500);

  const now = Date.now();
  const graceMs = GRACE_DAYS * 24 * 60 * 60 * 1000;
  let activated = 0, graceStarted = 0, restored = 0, suspended = 0;

  for (const request of requests || []) {
    if (request.manual_override) continue;
    const tag = normalizeTag(request.player_tag);
    const isInClan = !!tag && tags.has(tag);

    if (isInClan) {
      const wasAway = !!request.left_at;
      const { error: updateError } = await admin
        .from("chat_access_requests")
        .update({
          status: "accepted",
          left_at: null,
          verified_at: new Date(now).toISOString(),
          updated_at: new Date(now).toISOString(),
        })
        .eq("user_id", request.user_id);
      if (updateError) continue;

      const { error: memberError } = await admin
        .from("chat_members")
        .upsert({ user_id: request.user_id }, { onConflict: "user_id" });
      const officialName = tags.get(tag!)?.name?.trim();
      if (!memberError && officialName) {
        await admin.from("chat_profiles").insert(
          { user_id: request.user_id, nickname: officialName.slice(0, 24) },
        );
      }
      if (!memberError) {
        if (request.status === "pending") activated++;
        else if (wasAway) restored++;
      }
      continue;
    }

    if (request.status === "pending") continue;

    if (!request.left_at) {
      const { error: updateError } = await admin
        .from("chat_access_requests")
        .update({ left_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString() })
        .eq("user_id", request.user_id);
      if (!updateError) graceStarted++;
      continue;
    }

    const leftAt = Date.parse(request.left_at);
    if (Number.isFinite(leftAt) && now - leftAt >= graceMs) {
      const { error: deleteError } = await admin
        .from("chat_members")
        .delete()
        .eq("user_id", request.user_id);
      if (!deleteError) suspended++;
    }
  }

  return json({ status: "ok", activated, graceStarted, restored, suspended });
}

// La passerelle Supabase vérifie la signature du JWT avant d'appeler cette fonction
// (verify_jwt=true). On lit ensuite son rôle pour distinguer l'appel serveur planifié
// des sessions utilisateur : une clé service_role n'est pas un utilisateur Auth.
function getJwtRole(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const encoded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=")));
    return typeof payload.role === "string" ? payload.role : null;
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);

  const authorization = req.headers.get("Authorization") || "";
  const token = authorization.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Authentification requise." }, 401);

  // Autoriser le contrôle serveur uniquement si le jeton correspond exactement
  // au secret service_role stocké côté serveur. Les jetons utilisateurs sont validés
  // séparément par admin.auth.getUser(token) ci-dessous.
  if (token === SERVICE_ROLE_KEY) {
    let body: Record<string, unknown> = {};
    try { body = await req.json(); } catch { /* corps facultatif */ }
    if (body.action !== "reconcile") return json({ error: "Action serveur inconnue." }, 400);
    return await reconcile();
  }

  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || !authData.user) return json({ error: "Session invalide." }, 401);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Corps JSON invalide." }, 400); }
  if (body.action !== "register") return json({ error: "Action inconnue." }, 400);

  return await register(
    authData.user.id,
    !!authData.user.email_confirmed_at,
    body,
  );
});
