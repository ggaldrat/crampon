"""Ordre des modeles dans les regles Crampon d'apres le banc de qualite (29/12/2026).

Le banc tourne la nuit sur le serveur de Crampon (crampon/banc) et publie
notes-banc.json, recopie par le workflow dans <veille-data>/banc/. Critere,
fixe une fois (accord de Guillaume le 29/12/2026) :

- exclus d'office : modeles qui raisonnent a voix haute (meme regle que
  crampon-commun/src/speed.ts, d'apres le nom) et ceux que le banc a vus raisonner
  (champ « raisonne » de notes-banc.json, depuis le 02/01/2027) ; les echecs du moteur sont deja retires par
  modeles_compatibilite.csv ;
- dans une gamme, les modeles qui ont fini leurs passages au banc passent
  devant, par note (reponses justes avec les reglages du telephone), puis par
  vitesse au banc ; les autres gardent leur ordre d'avant, a la suite ;
- la tete publiee ne change que si le nouveau premier la bat d'au moins MARGE
  points, et apres deux calculs de suite (stabiliser_tetes) ; une tete pas
  encore notee reste en place ; une tete exclue reste tant qu'aucun modele de
  la gamme n'a de note complete (pas de changement a l'aveugle, qui ferait
  retelecharger deux fois) ;
- choix.csv (a la main, dans veille-data) impose une tete et prime sur tout ;
  avec jusqu_au_banc=oui, le choix est provisoire : il cesse des que le modele
  impose a fini ses passages au banc, et le banc reprend la main (decision de
  Guillaume, 29/12/2026).
"""
import csv
import datetime
import hashlib
import json
import re
import sys
from pathlib import Path

MARGE = 5

# memoire estimee (Go) des modeles que le banc peut ajouter a chaque gamme PC : un
# plancher, pour qu'un tout petit modele ne passe pas devant le gros d'une machine puissante
PC_BUDGET_RAM = {"petite": (0, 2.5), "moyenne": (2.0, 5.0), "haute": (4.0, 9.0)}


def raisonne(nom):
    return bool(re.search(r"thinking|reason|(^|[-_/])r1([-_.]|$)|qwq", nom or "", re.I))


def charger_notes(root):
    """{nom de fichier GGUF en minuscules: note} pour les modeles aux passages complets."""
    f = Path(root) / "banc" / "notes-banc.json"
    if not f.exists():
        return {}
    d = json.loads(f.read_text(encoding="utf-8"))
    return {m["fichier"].lower(): m for m in d.get("modeles", [])
            if m.get("complet") and m.get("juste") is not None}


def charger_choix(root):
    """{(plateforme, gamme): (hf_repo, hf_filename, raison, provisoire)} depuis choix.csv."""
    f = Path(root) / "choix.csv"
    if not f.exists():
        f.write_text("plateforme,gamme,hf_repo,hf_filename,raison,jusqu_au_banc\n"
                     "# exemple (ligne ignoree) : android,mid,bartowski/HuggingFaceTB_SmolLM3-3B-GGUF,"
                     "HuggingFaceTB_SmolLM3-3B-Q4_0.gguf,choix de Guillaume,oui\n", encoding="utf-8")
        return {}
    with open(f, encoding="utf-8") as fh:
        return {(r["plateforme"].strip(), r["gamme"].strip()): (r["hf_repo"].strip(), r["hf_filename"].strip(),
                                                                r.get("raison") or "",
                                                                (r.get("jusqu_au_banc") or "").strip().lower() == "oui")
                for r in csv.DictReader(fh) if r.get("plateforme") and not r["plateforme"].startswith("#")}


def _nom(c):
    return " ".join(str(c.get(k) or "") for k in ("display_name", "model", "hf_filename"))


def ordonner(cands, notes, publie, cle):
    """Liste ordonnee ; publie = cle de la tete publiee (ou None)."""
    note = lambda c: notes.get((c.get("hf_filename") or "").lower())
    # nom (Thinking, R1...) ou mesure du banc (champ « raisonne » de notes-banc.json, 02/01/2027)
    exclus = [c for c in cands if raisonne(_nom(c)) or (note(c) or {}).get("raisonne")]
    gardes = [c for c in cands if c not in exclus]
    notes_ = sorted([c for c in gardes if note(c)], key=lambda c: (-note(c)["juste"], -(note(c).get("tok_s_med") or 0)))
    liste = notes_ + [c for c in gardes if not note(c)]
    tete_pub = next((c for c in cands if cle(c) == publie), None)
    if tete_pub in exclus and not notes_:
        return [tete_pub] + liste, "tete exclue gardee : aucune note complete dans la gamme"
    if tete_pub is None or tete_pub in exclus or not liste:
        return liste, None
    if not note(tete_pub):
        return [tete_pub] + [c for c in liste if c is not tete_pub], "tete publiee pas encore notee"
    meilleur = notes_[0]
    if meilleur is not tete_pub and note(meilleur)["juste"] < note(tete_pub)["juste"] + MARGE:
        return [tete_pub] + [c for c in liste if c is not tete_pub], (
            f"{cle(meilleur)} ({note(meilleur)['juste']}) ne bat pas la tete ({note(tete_pub)['juste']}) de {MARGE} points")
    return liste, None


def appliquer_choix(cands, choix, cle, notes=None):
    """Met en tete le modele impose ; renvoie la liste et la cle imposee (ou None).
    Un choix provisoire (jusqu_au_banc=oui) cesse quand le modele impose a sa note
    complete : le banc reprend la main."""
    if not choix:
        return cands, None
    voulu = f"{choix[0]}/{choix[1]}"
    if len(choix) > 3 and choix[3] and (notes or {}).get(choix[1].lower()):
        print(f"choix.csv : {voulu} a fini ses passages au banc, le banc reprend la main", file=sys.stderr)
        return cands, None
    c = next((c for c in cands if cle(c) == voulu), None)
    if c is None:
        print(f"choix.csv : {voulu} absent de la gamme, ignore", file=sys.stderr)
        return cands, None
    return [c] + [x for x in cands if x is not c], voulu


def stabiliser(etat, gamme, liste, cle, force=None):
    """Deux calculs de suite avant de publier une nouvelle tete (comme
    stabiliser_tetes) ; une tete imposee par choix.csv passe tout de suite."""
    if not liste:
        return liste
    tete = cle(liste[0])
    e = etat.setdefault(gamme, {"publie": tete})
    if force:
        etat[gamme] = {"publie": force}
        return liste
    publie = next((c for c in liste if cle(c) == e["publie"]), None)
    if tete == e["publie"] or publie is None:
        etat[gamme] = {"publie": tete}
        return liste
    vu = e.get("vu", 0) + 1 if e.get("candidat") == tete else 1
    if vu >= 2:
        print(f"{gamme} : nouvelle tete publiee {tete} (avant {e['publie']})", file=sys.stderr)
        etat[gamme] = {"publie": tete}
        return liste
    print(f"{gamme} : tete {tete} en attente ({vu}/2), {e['publie']} reste en tete", file=sys.stderr)
    etat[gamme] = {"publie": e["publie"], "candidat": tete, "vu": vu}
    return [publie] + [c for c in liste if c is not publie]


# ---------------------------------------------------------------- PC

def _sha256_hf(repo, fichier, cache):
    """(taille, sha256) du fichier sur Hugging Face, garde en cache."""
    k = f"{repo}/{fichier}"
    if k in cache:
        return cache[k]
    import requests
    r = requests.get(f"https://huggingface.co/api/models/{repo}/tree/main", timeout=60,
                     headers={"User-Agent": "crampon-veille"})
    r.raise_for_status()
    for e in r.json():
        if e.get("path") == fichier and e.get("lfs"):
            cache[k] = (e["lfs"]["size"], e["lfs"]["oid"])
            return cache[k]
    raise LookupError(k)


def ram_estimee(octets):
    return round(octets / 1e9 * 1.3 + 0.7, 1)


def publier_regles_pc(root, base_path, notes, choix):
    """rules.pc.v1.json : gammes et modeles de base (veille/pc_rules_base.json),
    plus les modeles notes au banc qui tiennent dans le budget de la gamme,
    ordonnes comme pour le telephone. Reecrit seulement si le contenu change."""
    root = Path(root)
    base = json.loads(Path(base_path).read_text(encoding="utf-8"))
    sortie = root / "rules" / "rules.pc.v1.json"
    etat_path = root / "hf_gguf_history" / "tetes_pc.json"
    etat = json.loads(etat_path.read_text(encoding="utf-8")) if etat_path.exists() else {}
    cache = etat.pop("_sha256", {})
    if not etat and sortie.exists():
        avant = json.loads(sortie.read_text(encoding="utf-8"))
        etat = {t["id"]: {"publie": t["candidates"][0]} for t in avant["tiers"] if t.get("candidates")}
    modeles = dict(base["models"])
    for n in notes.values():
        if raisonne(n["nom"]) or raisonne(n["fichier"]) or n.get("raisonne"):
            continue
        if any(m["hf_filename"].lower() == n["fichier"].lower() for m in modeles.values()):
            continue
        try:
            taille, sha = _sha256_hf(n["depot"], n["fichier"], cache)
        except Exception as e:  # noqa: BLE001 - un modele injoignable attend le calcul suivant
            print(f"PC : {n['depot']}/{n['fichier']} sans empreinte ({e}), ignore", file=sys.stderr)
            continue
        cle = re.sub(r"[^a-z0-9.]+", "-", Path(n["fichier"]).stem.lower()).strip("-")
        modeles[cle] = {"display_name": n["nom"], "hf_repo": n["depot"], "hf_filename": n["fichier"],
                        "size_bytes": taille, "sha256": sha, "min_ram_gb": ram_estimee(taille)}
    vers = lambda k: {**modeles[k], "_cle": k}
    cle_de = lambda c: c["_cle"]
    tiers = []
    for t in base["tiers"]:
        bas, haut = PC_BUDGET_RAM.get(t["id"], (0, 99))
        pool = list(t["candidates"]) + [k for k in modeles if k not in t["candidates"]
                                        and k not in base["models"] and bas <= modeles[k]["min_ram_gb"] <= haut]
        cands = [vers(k) for k in pool]
        liste, pourquoi = ordonner(cands, notes, etat.get(t["id"], {}).get("publie"), cle_de)
        if pourquoi:
            print(f"PC {t['id']} : {pourquoi}", file=sys.stderr)
        c = choix.get(("pc", t["id"]))
        liste, force = appliquer_choix(liste, c, lambda x: f"{x['hf_repo']}/{x['hf_filename']}", notes)
        liste = stabiliser(etat, t["id"], liste, cle_de, force=cle_de(liste[0]) if force else None)
        tiers.append({**t, "candidates": [cle_de(c) for c in liste]})
    utilises = {k for t in tiers for k in t["candidates"]}
    corps = {"min_tg_tok_s": base["min_tg_tok_s"], "tiers": tiers,
             "models": {k: v for k, v in modeles.items() if k in utilises}}
    empreinte = hashlib.sha1(json.dumps(corps, sort_keys=True).encode()).hexdigest()[:8]
    avant = json.loads(sortie.read_text(encoding="utf-8")) if sortie.exists() else {}
    if avant.get("_empreinte") != empreinte:
        jour = datetime.datetime.now(datetime.timezone.utc)
        out = {"schema": base["schema"], "platform": "pc",
               "rules_version": f"{jour:%Y-%m-%d}+banc.{empreinte}",
               "updated_at": jour.strftime("%Y-%m-%dT%H:%M:%SZ"),
               "_note": base["_note"], **corps, "_empreinte": empreinte}
        sortie.parent.mkdir(parents=True, exist_ok=True)
        tmp = sortie.with_suffix(".tmp")
        tmp.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        tmp.replace(sortie)
        print(f"OK : regles PC {out['rules_version']} -> {sortie}", file=sys.stderr)
    etat["_sha256"] = cache
    etat_path.parent.mkdir(parents=True, exist_ok=True)
    etat_path.write_text(json.dumps(etat, ensure_ascii=False, indent=1), encoding="utf-8")
