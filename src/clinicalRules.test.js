import { describe, it, expect } from "vitest";
import clinicalRulesData from "./clinicalRules.json";
import panels from "./panels.json";
import { resolveGeneAlias } from "./geneAliases.js";
import { recommendByRules } from "./ruleEngine.js";

const rules = clinicalRulesData.rules;
const panelIds = new Set(panels.map((p) => p.id));
const byId = (id) => rules.find((r) => r.id === id);

describe("clinicalRules — referential integrity", () => {
  it("every recommended panel exists in panels.json", () => {
    for (const rule of rules) {
      for (const pid of rule.recommendedPanels) {
        expect(panelIds.has(pid), `${rule.id} → ${pid}`).toBe(true);
      }
    }
  });

  it("every recommendedCombinations partner exists in panels.json", () => {
    for (const panel of panels) {
      for (const combo of panel.recommendedCombinations || []) {
        expect(panelIds.has(combo.with), `${panel.id} ↔ ${combo.with}`).toBe(true);
      }
    }
  });

  it("combination is true exactly when a rule recommends more than one panel", () => {
    for (const rule of rules) {
      expect(rule.combination, rule.id).toBe(rule.recommendedPanels.length > 1);
    }
  });

  it("rule ids are unique", () => {
    const ids = rules.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("clinicalRules — haematology DNA/RNA components", () => {
  const hemato = rules.filter((r) => r.domain === "hematologia");
  const HEMATO_PANELS = new Set(["dna-hemato", "rna-hemato", "germinativo"]);

  it("haematology rules only recommend haematology components (or germline)", () => {
    for (const rule of hemato) {
      for (const pid of rule.recommendedPanels) {
        expect(HEMATO_PANELS.has(pid), `${rule.id} → ${pid}`).toBe(true);
      }
    }
  });

  it("every haematology rule includes the DNA component", () => {
    // The RNA arm detects fusions only; used alone it would miss the
    // mutations and CNV that define most haematological entities.
    for (const rule of hemato) {
      expect(rule.recommendedPanels, rule.id).toContain("dna-hemato");
    }
  });

  it.each(["lma", "lla", "neoplasias-eosinofilia"])(
    "%s combines DNA and RNA",
    (id) => {
      expect(byId(id).recommendedPanels).toEqual(["dna-hemato", "rna-hemato"]);
    },
  );

  it.each(["smd-nmp", "llc", "mastocitose", "waldenstrom", "lmc", "neoplasias-histiociticas"])(
    "%s uses the DNA component only",
    (id) => {
      expect(byId(id).recommendedPanels).toEqual(["dna-hemato"]);
    },
  );

  it("every haematology rule explains why it needs DNA only or DNA + RNA", () => {
    for (const rule of hemato) {
      expect(rule.componentRationale, rule.id).toEqual(expect.any(String));
      expect(rule.componentRationale.length, rule.id).toBeGreaterThan(40);
    }
  });

  it("linfoma does not route to RNA, and states that double hit needs FISH", () => {
    // Regression guard: the rule previously claimed RNA confirmed
    // MYC/BCL2/BCL6 double/triple hit. BCL2 and BCL6 have no fusion
    // coverage, and IG-partner translocations yield no chimeric transcript.
    const linfoma = byId("linfoma");
    expect(linfoma.recommendedPanels).not.toContain("rna-hemato");
    expect(linfoma.goals).not.toContain("RNA");
    const text = [...linfoma.rationale, ...linfoma.caveats].join(" ");
    expect(text).toMatch(/FISH/);
    expect(text).not.toMatch(/por RNA confirmam double/i);
  });
});

describe("panels — haematology split", () => {
  const dna = panels.find((p) => p.id === "dna-hemato");
  const rna = panels.find((p) => p.id === "rna-hemato");

  it("the integrated panel no longer exists", () => {
    expect(panelIds.has("dna-rna-hemato")).toBe(false);
  });

  it("DNA component holds the mutation and DNA-fusion sections", () => {
    expect(Object.keys(dna.secoes).sort()).toEqual(["coreDnaHemato", "dnaFusions"]);
  });

  it("RNA component holds only the RNA fusion section", () => {
    expect(Object.keys(rna.secoes)).toEqual(["rnaFusionBlood"]);
  });

  it.each([
    ["dna-hemato", () => dna],
    ["rna-hemato", () => rna],
  ])("%s gene list and total match its sections", (_, get) => {
    const panel = get();
    const union = new Set(Object.values(panel.secoes).flat());
    expect(panel.totalGenes).toBe(panel.genes.length);
    expect(new Set(panel.genes)).toEqual(union);
  });

  it("both components point to each other as a recommended combination", () => {
    expect(dna.recommendedCombinations.map((c) => c.with)).toContain("rna-hemato");
    expect(rna.recommendedCombinations.map((c) => c.with)).toContain("dna-hemato");
  });

  it("DNA and RNA components match the vendor spec (208 DNA / 94 RNA)", () => {
    // G2M Hemat NGS specification: "208* (DNA), 94 (RNA fusion genes)".
    expect(dna.totalGenes).toBe(208);
    expect(rna.totalGenes).toBe(94);
  });

  it.each([
    ["dna-hemato", () => dna],
    ["rna-hemato", () => rna],
  ])("%s uses only canonical symbols, so one gene never appears under two names", (_, get) => {
    // Regression: the DNA component listed MECOM as "EVI1" while the RNA
    // component used "MECOM", so a lookup for MECOM wrongly concluded that
    // MECOM rearrangements were RNA-only.
    const nonCanonical = get().genes.filter((g) => resolveGeneAlias(g).toUpperCase() !== g.toUpperCase());
    expect(nonCanonical).toEqual([]);
  });

  it("fusions cited as RNA-only really have no DNA fusion coverage", () => {
    const dnaFusions = new Set(dna.secoes.dnaFusions);
    const rnaFusions = new Set(rna.secoes.rnaFusionBlood);
    for (const g of ["KAT6A", "CREBBP", "FUS", "ERG", "NPM1", "MLF1"]) {
      expect(dnaFusions.has(g), `${g} tem cobertura de fusão no ADN`).toBe(false);
      expect(rnaFusions.has(g), `${g} ausente do RNA`).toBe(true);
    }
  });

  it("BCL2, BCL6 and CRLF2 have no fusion coverage in either component", () => {
    // Anchors the linfoma (double/triple hit needs FISH) and lla (P2RY8::CRLF2
    // not covered) caveats to the data. Verified against the vendor's
    // "Hemat NGS Panel gene list" (core / DNA Fusions / RNA-fusion-blood):
    // all three sit only in the core mutation block. If the vendor ever adds
    // fusion coverage for them, this fails and the rule text must be revisited.
    const fusion = new Set([...dna.secoes.dnaFusions, ...rna.secoes.rnaFusionBlood]);
    for (const g of ["BCL2", "BCL6", "CRLF2"]) {
      expect(fusion.has(g), `${g} ganhou cobertura de fusão`).toBe(false);
      expect(dna.secoes.coreDnaHemato, g).toContain(g);
    }
  });

  it("the haematology components declare blood / bone marrow in EDTA", () => {
    for (const panel of [dna, rna]) {
      expect(panel.amostras.every((a) => /EDTA/.test(a)), panel.id).toBe(true);
    }
  });

  it("MECOM rearrangements are covered by both components", () => {
    expect(dna.secoes.dnaFusions).toContain("MECOM");
    expect(rna.secoes.rnaFusionBlood).toContain("MECOM");
  });
});

describe("clinicalRules — 188 partial coverage of tumour suppressors (institutional document, 2026-11)", () => {
  // panels.json lacks the recommender's derived fields (icon etc.), but the
  // engine only needs ids to resolve recommendedPanels.
  const solid = (tumor, extra = {}) =>
    recommendByRules({ tumor, domain: "oncologia-solida", context: [], goals: [], ...extra }, rules, panels);

  it("plain colorectal still routes to the 188", () => {
    expect(solid("Colorretal").rule.id).toBe("colorretal");
  });

  it("colorectal tumour with polyposis / synchronous lesions routes to the 1021", () => {
    const res = solid("Colorretal", { context: ["polipose / síncronos"] });
    expect(res.rule.id).toBe("ccr-polipose-tumoral");
    expect(res.rule.recommendedPanels).toEqual(["dna-alargado"]);
  });

  it("without a domain, polyposis and Lynch suspicion still route to the germline rules", () => {
    const any = (tumor, context) => recommendByRules({ tumor, context, goals: [] }, rules, panels).rule.id;
    expect(any("Polipose", [])).toBe("ccr-hereditario-polipose");
    expect(any("Colorretal", ["hereditário"])).toBe("lynch");
    expect(any("Colorretal", ["polipose / síncronos"])).toBe("ccr-hereditario-polipose");
  });

  it("the tumour polyposis rule keeps the germline blood test", () => {
    expect(byId("ccr-polipose-tumoral").caveats.join(" ")).toMatch(/germinativo em sangue/);
  });

  it("the colorectal rule warns that a negative APC on the 188 is not informative", () => {
    const text = byId("colorretal").caveats.join(" ");
    expect(text).toMatch(/APC/);
    expect(text).toMatch(/codão 1309/);
    expect(text).toMatch(/não é informativo/);
  });

  it("the breast rule sends lobular carcinoma needing CDH1 to the 1021", () => {
    expect(byId("mama-somatico").caveats.join(" ")).toMatch(/lobular.*CDH1.*1021/s);
  });

  it("the germline polyposis rule points tumour tissue to the 1021", () => {
    expect(byId("ccr-hereditario-polipose").caveats.join(" ")).toMatch(/1021/);
  });
});

describe("clinicalRules — meningioma routes to the expanded panel", () => {
  // Lab rule (Nov 2026): the 188-gene panel cannot assess 1p/14q/18q, has only
  // scattered points on 22q/6q and covers NF2 exon 9 only, so every meningioma
  // sequenced on it ended with an inconclusive CNV profile and a 1021 request.
  const rule = byId("snc-meningioma");

  it("exists and recommends only the expanded DNA panel", () => {
    expect(rule).toBeDefined();
    expect(rule.recommendedPanels).toEqual(["dna-alargado"]);
    expect(rule.combination).toBe(false);
  });

  it.each(["Meningioma", "meningioma atípico", "Meningioma grau 2", "Meningioma do SNC", "Tumor cerebral meningioma"])(
    "'%s' is matched by the meningioma rule, not by the glioma rule",
    (tumor) => {
      const res = recommendByRules({ tumor, context: [], goals: [] }, rules, panels);
      expect(res.rule?.id).toBe("snc-meningioma");
      expect(res.panels.map((p) => p.id)).toEqual(["dna-alargado"]);
    },
  );

  it("plain CNS inputs still go to the glioma rule", () => {
    for (const tumor of ["SNC", "Glioblastoma", "Tumor cerebral"]) {
      const res = recommendByRules({ tumor, context: [], goals: [] }, rules, panels);
      expect(res.rule?.id, tumor).toBe("snc-glioma");
    }
  });

  it("the expanded panel covers the WHO CNS5 grading and NF2 genes", () => {
    const expanded = new Set(panels.find((p) => p.id === "dna-alargado").genes);
    for (const g of ["TERT", "CDKN2A", "CDKN2B", "NF2", "AKT1", "SMO", "TRAF7", "KLF4"]) {
      expect(expanded.has(g), g).toBe(true);
    }
  });

  it("states the 188-panel limitation and the TERT/CDKN2A grade 3 criteria", () => {
    const text = rule.rationale.join(" ");
    expect(text).toMatch(/TERT/);
    expect(text).toMatch(/CDKN2A/);
    expect(text).toMatch(/188 genes/);
    expect(text).toMatch(/1p, 14q nem 18q/);
  });
});
