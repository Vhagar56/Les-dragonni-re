import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const LIVE_ROSTER_URL = "https://lesdragonniere.pages.dev/api/clan-live/full";
const ROSTER_URL = "https://raw.githubusercontent.com/Vhagar56/Les-dragonni-re/main/data/members.json";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type RosterMember = { tag?: string; name?: string };
type Roster = { updatedAt?: string; clan?:{tag?:string;members?:number}; members?: RosterMember[] };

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

function validateRoster(roster:Roster, envelopeStamp?:unknown):{roster:Roster;tags:Map<string,RosterMember>} {
  const updatedAt=typeof roster?.updatedAt==="string"?Date.parse(roster.updatedAt):NaN;
  if(!Number.isFinite(updatedAt)||updatedAt>Date.now()||Date.now()-updatedAt>4*60*60*1000)throw Error("Liste du clan trop ancienne ou horodatage invalide.");
  if(envelopeStamp!==undefined&&(typeof envelopeStamp!=="string"||Date.parse(envelopeStamp)!==updatedAt||Date.now()-updatedAt>30*60*1000))throw Error("Relevé rapide incohérent ou ancien.");
  if(roster.clan?.tag!=="#2U02QL99C"||!Array.isArray(roster.members)||!Number.isInteger(roster.clan?.members)||roster.members.length!==roster.clan?.members||roster.members.length<1||roster.members.length>50)throw Error("Liste officielle du clan incomplète.");
  const tags=new Map<string,RosterMember>();
  for(const member of roster.members){
    const tag=normalizeTag(member?.tag);
    if(!tag||tags.has(tag)||typeof member.name!=="string"||!member.name.trim())throw Error("Liste officielle du clan invalide.");
    tags.set(tag,member);
  }
  return {roster,tags};
}
async function getRoster():Promise<{roster:Roster;tags:Map<string,RosterMember>}> {
  const options={headers:{"Accept":"application/json","Cache-Control":"no-cache"},signal:AbortSignal.timeout(6000)};
  try{
    const response=await fetch(LIVE_ROSTER_URL,options);
    if(!response.ok)throw Error("Relevé rapide indisponible.");
    const envelope=await response.json();
    if(typeof envelope?.updated_at!=="string"||!envelope?.payload?.members)throw Error("Relevé rapide incomplet.");
    return validateRoster(envelope.payload.members,envelope.updated_at);
  }catch{
    try{
      const response=await fetch(ROSTER_URL,{...options,signal:AbortSignal.timeout(6000)});
      if(!response.ok)throw Error("Sauvegarde officielle indisponible.");
      return validateRoster(await response.json());
    }catch{throw Error("La liste officielle du clan est indisponible ou trop ancienne. Aucune décision automatique n’a été prise.");}
  }
}

type RequestRow = {user_id:string; nickname:string; player_tag:string; status:string; manual_override:boolean; left_at:string|null; updated_at:string; verified_at:string|null};
const requestColumns = "user_id,nickname,player_tag,status,manual_override,left_at,updated_at,verified_at";
const statusMessages: Record<string,[number,string]> = {
 accepted:[200,"Tag reconnu ! Ton accès membre est activé."],
 pending:[202,"Ton tag n'apparaît pas encore dans la liste du clan. Ta demande est enregistrée pour vérification."],
 invalid_tag:[400,"Le tag Clash of Clans n'est pas valide."],
 invalid_nickname:[400,"Le pseudo doit contenir entre 2 et 24 caractères."],
 manual_review:[409,"Une décision manuelle a déjà été prise. Contacte un administrateur du clan."],
 tag_refused:[409,"Ce tag a déjà fait l'objet d'un refus manuel."],
 tag_already_used:[409,"Ce tag est déjà associé à un autre compte."],
 identity_locked:[409,"L’identité de ce compte est déjà vérifiée. Contacte un administrateur."],
 banned:[403,"Ce compte est suspendu."],
 correction_not_allowed:[409,"Ce compte n'est pas éligible à la correction automatique."],
 request_changed:[409,"Ta demande a changé. Actualise ton espace membre avant de réessayer."],
 database_error:[500,"La vérification du compte est temporairement indisponible."],
};
function result(code:string, extra:Record<string,unknown>={}) {
  const [http,message]=statusMessages[code]||statusMessages.database_error;
  return json({status:statusMessages[code]?code:"database_error",message,...extra},http);
}
async function apply(userId:string, action:string, tag:string|null, nickname:string, officialName:string|null, inClan:boolean, metadataTag:string|null, existing:RequestRow|null) {
  const {data,error}=await admin.rpc("clan_membership_apply_guarded",{
    p_user:userId,p_action:action,p_tag:tag,p_nickname:nickname,p_official_name:officialName,
    p_in_clan:inClan,p_metadata_tag:metadataTag,p_expected_tag:existing?.player_tag??null,
    p_expected_status:existing?.status??null,p_expected_updated:existing?.updated_at??null,p_expected_left:existing?.left_at??null,
  });
  return error||typeof data!=="string"?"database_error":data;
}
async function register(user: {id:string;email_confirmed_at?:string;user_metadata?:Record<string,unknown>}, body:Record<string,unknown>) {
  if(!user.email_confirmed_at)return json({status:"email_unconfirmed",message:"Confirme d'abord ton adresse e-mail."},403);
  const correction=body.action==="correct_tag";
  const {data:row,error}=await admin.from("chat_access_requests").select(requestColumns).eq("user_id",user.id).maybeSingle();
  if(error)return result("database_error");
  const existing=row as RequestRow|null;
  const rawTag=user.user_metadata?.player_tag;
  const metadataTag=normalizeTag(rawTag);
  const nickname=existing?.nickname||(typeof user.user_metadata?.nickname==="string"?user.user_metadata.nickname.trim():"");
  // A saved request is authoritative on normal retry. A stale browser metadata value cannot undo a correction.
  const playerTag=correction?normalizeTag(body.playerTag):existing?.player_tag??metadataTag;
  if(correction&&!existing&&(typeof rawTag!=="string"||!rawTag.trim()))return result("correction_not_allowed");
  let member:RosterMember|undefined;
  if(playerTag&&nickname.length>=2&&nickname.length<=24){
    try{member=(await getRoster()).tags.get(playerTag);}
    catch(error){return json({status:"roster_unavailable",message:error instanceof Error?error.message:"Vérification indisponible."},503);}
  }
  const officialName=member?.name?.trim().slice(0,24)||null;
  const code=await apply(user.id,correction?"correct_tag":"register",playerTag,nickname,officialName,!!member,metadataTag,existing);
  if(code!=="accepted"&&code!=="pending")return result(code);
  // Keep the Auth metadata in sync after a committed request. Its value is never authority
  // for an existing request, so an unavailable Auth update cannot undo the saved correction.
  let metadataSaved=true;
  if(correction&&playerTag&&metadataTag!==playerTag){
    try{const update=await admin.auth.admin.updateUserById(user.id,{user_metadata:{player_tag:playerTag}});metadataSaved=!update.error;}
    catch{metadataSaved=false;}
  }
  return result(code,{playerTag,metadataSaved});
}
async function reconcile(){
  let tags:Map<string,RosterMember>;
  try{({tags}=await getRoster());}
  catch(error){return json({status:"roster_unavailable",message:error instanceof Error?error.message:"Synchronisation indisponible."},503);}
  const {data:requests,error}=await admin.from("chat_access_requests").select(requestColumns).in("status",["accepted","pending"]);
  if(error)return result("database_error");
  let activated=0,graceStarted=0,restored=0,suspended=0;
  for(const request of (requests||[]) as RequestRow[]){
    if(request.manual_override)continue;
    const tag=normalizeTag(request.player_tag),member=tag?tags.get(tag):undefined;
    const code=await apply(request.user_id,"reconcile",tag,request.nickname,member?.name?.trim().slice(0,24)||null,!!member,null,request);
    if(code==="activated")activated++;else if(code==="grace_started")graceStarted++;else if(code==="restored")restored++;else if(code==="suspended")suspended++;
  }
  return json({status:"ok",activated,graceStarted,restored,suspended});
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

  // La passerelle valide la signature du JWT (verify_jwt=true).
  // Le rôle service_role est réservé aux appels serveur; les sessions utilisateur
  // passent ensuite par admin.auth.getUser(token).
  if (getJwtRole(token) === "service_role") {
    let body: Record<string, unknown> = {};
    try { body = await req.json(); } catch { /* corps facultatif */ }
    if (body.action !== "reconcile") return json({ error: "Action serveur inconnue." }, 400);
    return await reconcile();
  }

  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || !authData.user) return json({ error: "Session invalide." }, 401);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Corps JSON invalide." }, 400); }
  if (body.action !== "register" && body.action !== "correct_tag") return json({ error: "Action inconnue." }, 400);
  return await register(authData.user,body);
});
