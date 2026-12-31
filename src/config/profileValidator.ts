import {
  LabelProfile,
  ProfileParseResult,
  ProfileValidationIssue,
  ProfileValidationResult,
} from "./profileTypes";
import { getString } from "../utils/locale";

// Decoders insert this character where the original one could not be read.
const REPLACEMENT_CHARACTER = "\uFFFD";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function isNonEmptyText(value: unknown) {
  return typeof value === "string" && !!value.trim();
}

function isParentBibliographyBehavior(value: unknown) {
  return value === "add-parent-uncited" || value === "no-parent-injection";
}

function isCreatorSeedMode(value: unknown) {
  return value === "authors-editors-to-editors" || value === "none";
}

function hasToolLabel(value: unknown): value is Record<string, unknown> {
  return (
    isPlainObject(value) &&
    isNonEmptyText(value.menuLabel) &&
    (value.menuLabelEn === undefined || isNonEmptyText(value.menuLabelEn))
  );
}

function validChecklist(value: unknown) {
  return (
    hasToolLabel(value) &&
    isNonEmptyText(value.title) &&
    isNonEmptyText(value.intro) &&
    Array.isArray(value.steps) &&
    value.steps.length > 0 &&
    value.steps.every(
      (step) =>
        isPlainObject(step) &&
        isNonEmptyText(step.title) &&
        isNonEmptyText(step.text),
    )
  );
}

function validLibraryCheck(value: unknown) {
  if (!hasToolLabel(value)) return false;
  const key = (name: unknown) =>
    typeof name === "string" && /^[a-zA-Z][a-zA-Z0-9]*$/.test(name);
  const fields = (list: unknown) =>
    Array.isArray(list) && list.length > 0 && list.every(key);
  const optionalFlag = (flag: unknown) =>
    flag === undefined || typeof flag === "boolean";
  if (
    !optionalFlag(value.uniqueShortTitles) ||
    !optionalFlag(value.checkParents)
  )
    return false;
  if (value.types !== undefined && !isPlainObject(value.types)) return false;
  const rules = Object.entries(value.types ?? {});
  if (!rules.length && !value.checkParents && !value.uniqueShortTitles)
    return false;
  return rules.every(([type, rule]) => {
    if (!key(type) || !isPlainObject(rule)) return false;
    const { required, duplicateBy, pageRange, checkNames, anyOf } = rule;
    return (
      !!(required || duplicateBy || pageRange || checkNames || anyOf) &&
      optionalFlag(pageRange) &&
      optionalFlag(checkNames) &&
      (required === undefined || fields(required)) &&
      (duplicateBy === undefined || fields(duplicateBy)) &&
      (anyOf === undefined ||
        (Array.isArray(anyOf) && anyOf.length > 0 && anyOf.every(fields)))
    );
  });
}

const CREATOR_ROWS_POSITIONS = ["afterTitle", "afterFields"];

function validateCreatorRows(
  creatorRowsRaw: unknown,
  itemTypeKey: string,
  itemTypePath: string,
  warnings: ProfileValidationIssue[],
) {
  if (creatorRowsRaw === undefined) return;
  const field = `itemTypes.${itemTypeKey}.creatorRows`;
  const path = `${itemTypePath}/creatorRows`;
  if (!isPlainObject(creatorRowsRaw)) {
    warnings.push({
      code: "item-type-creator-rows-not-object",
      severity: "warning",
      message: getString("validation-object", { args: { field } }),
      path,
    });
    return;
  }
  const position = creatorRowsRaw.position;
  if (
    position !== undefined &&
    (typeof position !== "string" || !CREATOR_ROWS_POSITIONS.includes(position))
  ) {
    warnings.push({
      code: "item-type-creator-rows-invalid-value",
      severity: "warning",
      message: getString("validation-invalid-value", {
        args: {
          value: String(position),
          field: `${field}.position`,
          allowed: "'afterTitle', 'afterFields'",
        },
      }),
      path: `${path}/position`,
    });
  }
  const warn = creatorRowsRaw.warnNameWithoutFirstName;
  if (warn !== undefined && typeof warn !== "boolean") {
    warnings.push({
      code: "item-type-creator-rows-invalid-value",
      severity: "warning",
      message: getString("validation-invalid-value", {
        args: {
          value: String(warn),
          field: `${field}.warnNameWithoutFirstName`,
          allowed: "true, false",
        },
      }),
      path: `${path}/warnNameWithoutFirstName`,
    });
  }
}

function createResult(
  errors: ProfileValidationIssue[],
  warnings: ProfileValidationIssue[],
): ProfileValidationResult {
  return {
    isValid: errors.length === 0,
    errors,
    warnings,
  };
}

export function validateProfileObject(
  profile: unknown,
): ProfileValidationResult {
  const errors: ProfileValidationIssue[] = [];
  const warnings: ProfileValidationIssue[] = [];

  if (!isPlainObject(profile)) {
    errors.push({
      code: "root-not-object",
      severity: "error",
      message: getString("validation-root"),
      path: "#",
    });
    return createResult(errors, warnings);
  }

  if (
    profile.completionChecklist !== undefined &&
    !validChecklist(profile.completionChecklist)
  ) {
    errors.push({
      code: "invalid-completion-checklist",
      severity: "error",
      message: getString("review-invalid-list"),
      path: "#/completionChecklist",
    });
  }
  if (
    profile.libraryCheck !== undefined &&
    !validLibraryCheck(profile.libraryCheck)
  ) {
    errors.push({
      code: "invalid-library-check",
      severity: "error",
      message: getString("review-invalid-check"),
      path: "#/libraryCheck",
    });
  }

  const damagedCharacters =
    JSON.stringify(profile).split(REPLACEMENT_CHARACTER).length - 1;
  if (damagedCharacters > 0) {
    warnings.push({
      code: "damaged-characters",
      severity: "warning",
      message: getString("validation-damaged-characters", {
        args: { count: damagedCharacters },
      }),
      path: "#",
    });
  }

  if (
    profile.caseTitleAutoFill !== undefined &&
    typeof profile.caseTitleAutoFill !== "boolean"
  ) {
    errors.push({
      code: "case-title-auto-fill-not-boolean",
      severity: "error",
      message: getString("validation-boolean"),
      path: "#/caseTitleAutoFill",
    });
  }

  const caseDecisionTypesRaw = profile.caseDecisionTypes;
  if (caseDecisionTypesRaw !== undefined) {
    if (!Array.isArray(caseDecisionTypesRaw)) {
      warnings.push({
        code: "case-decision-types-not-array",
        severity: "warning",
        message: getString("validation-array", {
          args: { field: "caseDecisionTypes" },
        }),
        path: "#/caseDecisionTypes",
      });
    } else {
      caseDecisionTypesRaw.forEach((entry: unknown, index: number) => {
        // Either text ("Urt.") or { value: "Urt.", label: "Urteil" }.
        let invalidPart: "" | "value" | "label" | null = null;
        if (typeof entry === "string") {
          invalidPart = entry.trim() ? null : "";
        } else if (isPlainObject(entry)) {
          if (!isNonEmptyText(entry.value)) {
            invalidPart = "value";
          } else if (
            entry.label !== undefined &&
            !isNonEmptyText(entry.label)
          ) {
            invalidPart = "label";
          }
        } else {
          invalidPart = "";
        }
        if (invalidPart === null) {
          return;
        }
        const suffix = invalidPart ? `.${invalidPart}` : "";
        const pathSuffix = invalidPart ? `/${invalidPart}` : "";
        warnings.push({
          code: "case-decision-type-invalid-entry",
          severity: "warning",
          message: getString("validation-text-entry", {
            args: { field: `caseDecisionTypes[${index}]${suffix}` },
          }),
          path: `#/caseDecisionTypes/${index}${pathSuffix}`,
        });
      });
    }
  }

  if (
    profile.newItemMenuTypes !== undefined &&
    !Array.isArray(profile.newItemMenuTypes)
  ) {
    warnings.push({
      code: "new-item-menu-types-not-array",
      severity: "warning",
      message: getString("validation-array", {
        args: { field: "newItemMenuTypes" },
      }),
      path: "#/newItemMenuTypes",
    });
  }

  const parentUriRaw = profile.parentUri;
  if (parentUriRaw !== undefined) {
    if (!isPlainObject(parentUriRaw)) {
      warnings.push({
        code: "parent-uri-not-object",
        severity: "warning",
        message: getString("validation-object", {
          args: { field: "parentUri" },
        }),
        path: "#/parentUri",
      });
    } else {
      const behaviorByChildTypeRaw =
        parentUriRaw.bibliographyBehaviorByChildType;
      if (behaviorByChildTypeRaw !== undefined) {
        if (!isPlainObject(behaviorByChildTypeRaw)) {
          warnings.push({
            code: "parent-uri-behavior-not-object",
            severity: "warning",
            message: getString("validation-object", {
              args: { field: "parentUri.bibliographyBehaviorByChildType" },
            }),
            path: "#/parentUri/bibliographyBehaviorByChildType",
          });
        } else {
          for (const [childTypeName, behaviorRaw] of Object.entries(
            behaviorByChildTypeRaw,
          )) {
            if (isParentBibliographyBehavior(behaviorRaw)) {
              continue;
            }

            warnings.push({
              code: "parent-uri-behavior-invalid-value",
              severity: "warning",
              message: getString("validation-invalid-value", {
                args: {
                  value: String(behaviorRaw),
                  field: `parentUri.bibliographyBehaviorByChildType.${childTypeName}`,
                  allowed: "'add-parent-uncited', 'no-parent-injection'",
                },
              }),
              path: `#/parentUri/bibliographyBehaviorByChildType/${childTypeName}`,
            });
          }
        }
      }

      const relationsRaw = parentUriRaw.relations;
      if (relationsRaw !== undefined) {
        if (!Array.isArray(relationsRaw)) {
          warnings.push({
            code: "parent-uri-relations-not-array",
            severity: "warning",
            message: getString("validation-array", {
              args: { field: "parentUri.relations" },
            }),
            path: "#/parentUri/relations",
          });
        } else {
          for (
            let relationIndex = 0;
            relationIndex < relationsRaw.length;
            relationIndex++
          ) {
            const relationRaw = relationsRaw[relationIndex];
            const relationPath = `#/parentUri/relations/${relationIndex}`;

            if (!isPlainObject(relationRaw)) {
              warnings.push({
                code: "parent-uri-relation-not-object",
                severity: "warning",
                message: getString("validation-object", {
                  args: { field: `parentUri.relations[${relationIndex}]` },
                }),
                path: relationPath,
              });
              continue;
            }

            const childType = normalizeText(relationRaw.childType);
            if (!childType) {
              warnings.push({
                code: "parent-uri-relation-child-type-missing",
                severity: "warning",
                message: getString("validation-missing", {
                  args: {
                    field: `parentUri.relations[${relationIndex}].childType`,
                  },
                }),
                path: `${relationPath}/childType`,
              });
            }

            const parentType = normalizeText(relationRaw.parentType);
            if (!parentType) {
              warnings.push({
                code: "parent-uri-relation-parent-type-missing",
                severity: "warning",
                message: getString("validation-missing", {
                  args: {
                    field: `parentUri.relations[${relationIndex}].parentType`,
                  },
                }),
                path: `${relationPath}/parentType`,
              });
            }

            const bibliographyBehaviorRaw = relationRaw.bibliographyBehavior;
            if (
              bibliographyBehaviorRaw !== undefined &&
              !isParentBibliographyBehavior(bibliographyBehaviorRaw)
            ) {
              warnings.push({
                code: "parent-uri-behavior-invalid-value",
                severity: "warning",
                message: getString("validation-invalid-value", {
                  args: {
                    value: String(bibliographyBehaviorRaw),
                    field: `parentUri.relations[${relationIndex}].bibliographyBehavior`,
                    allowed: "'add-parent-uncited', 'no-parent-injection'",
                  },
                }),
                path: `${relationPath}/bibliographyBehavior`,
              });
            }

            const creatorSeedModeRaw = relationRaw.creatorSeedMode;
            if (
              creatorSeedModeRaw !== undefined &&
              !isCreatorSeedMode(creatorSeedModeRaw)
            ) {
              warnings.push({
                code: "parent-uri-relation-creator-seed-mode-invalid-value",
                severity: "warning",
                message: getString("validation-invalid-value", {
                  args: {
                    value: String(creatorSeedModeRaw),
                    field: `parentUri.relations[${relationIndex}].creatorSeedMode`,
                    allowed: "'authors-editors-to-editors', 'none'",
                  },
                }),
                path: `${relationPath}/creatorSeedMode`,
              });
            }

            const askParentAuthorsRaw = relationRaw.askParentAuthorsAsEditors;
            if (
              askParentAuthorsRaw !== undefined &&
              typeof askParentAuthorsRaw !== "boolean"
            ) {
              warnings.push({
                code: "parent-uri-relation-ask-parent-authors-as-editors-not-boolean",
                severity: "warning",
                message: getString("validation-invalid-value", {
                  args: {
                    value: String(askParentAuthorsRaw),
                    field: `parentUri.relations[${relationIndex}].askParentAuthorsAsEditors`,
                    allowed: "true, false",
                  },
                }),
                path: `${relationPath}/askParentAuthorsAsEditors`,
              });
            }

            const menuExampleRaw = relationRaw.menuExample;
            if (
              menuExampleRaw !== undefined &&
              (typeof menuExampleRaw !== "string" || !menuExampleRaw.trim())
            ) {
              warnings.push({
                code: "parent-uri-relation-menu-example-invalid",
                severity: "warning",
                message: getString("validation-text-entry", {
                  args: {
                    field: `parentUri.relations[${relationIndex}].menuExample`,
                  },
                }),
                path: `${relationPath}/menuExample`,
              });
            }

            const lockedFieldsRaw = relationRaw.lockedFields;
            if (lockedFieldsRaw === undefined) {
              continue;
            }

            if (!Array.isArray(lockedFieldsRaw)) {
              warnings.push({
                code: "parent-uri-relation-locked-fields-not-array",
                severity: "warning",
                message: getString("validation-array", {
                  args: {
                    field: `parentUri.relations[${relationIndex}].lockedFields`,
                  },
                }),
                path: `${relationPath}/lockedFields`,
              });
              continue;
            }

            for (
              let lockedFieldIndex = 0;
              lockedFieldIndex < lockedFieldsRaw.length;
              lockedFieldIndex++
            ) {
              const lockedFieldRaw = lockedFieldsRaw[lockedFieldIndex];
              const lockedFieldPath = `${relationPath}/lockedFields/${lockedFieldIndex}`;

              if (!isPlainObject(lockedFieldRaw)) {
                warnings.push({
                  code: "parent-uri-relation-locked-field-not-object",
                  severity: "warning",
                  message: getString("validation-object", {
                    args: {
                      field: `parentUri.relations[${relationIndex}].lockedFields[${lockedFieldIndex}]`,
                    },
                  }),
                  path: lockedFieldPath,
                });
                continue;
              }

              const parentField = normalizeText(lockedFieldRaw.parentField);
              if (!parentField) {
                warnings.push({
                  code: "parent-uri-relation-locked-field-parent-missing",
                  severity: "warning",
                  message: getString("validation-missing", {
                    args: {
                      field: `parentUri.relations[${relationIndex}].lockedFields[${lockedFieldIndex}].parentField`,
                    },
                  }),
                  path: `${lockedFieldPath}/parentField`,
                });
              }

              const childField = normalizeText(lockedFieldRaw.childField);
              if (!childField) {
                warnings.push({
                  code: "parent-uri-relation-locked-field-child-missing",
                  severity: "warning",
                  message: getString("validation-missing", {
                    args: {
                      field: `parentUri.relations[${relationIndex}].lockedFields[${lockedFieldIndex}].childField`,
                    },
                  }),
                  path: `${lockedFieldPath}/childField`,
                });
              }

              const requiredRaw = lockedFieldRaw.required;
              if (
                requiredRaw !== undefined &&
                typeof requiredRaw !== "boolean"
              ) {
                warnings.push({
                  code: "parent-uri-relation-locked-field-required-invalid-value",
                  severity: "warning",
                  message: getString("validation-invalid-value", {
                    args: {
                      value: String(requiredRaw),
                      field: `parentUri.relations[${relationIndex}].lockedFields[${lockedFieldIndex}].required`,
                      allowed: "true, false",
                    },
                  }),
                  path: `${lockedFieldPath}/required`,
                });
              }
            }
          }
        }
      }
    }
  }

  const itemTypesRaw = profile.itemTypes;
  if (itemTypesRaw === undefined) {
    return createResult(errors, warnings);
  }

  if (!isPlainObject(itemTypesRaw)) {
    warnings.push({
      code: "item-types-not-object",
      severity: "warning",
      message: getString("validation-object", { args: { field: "itemTypes" } }),
      path: "#/itemTypes",
    });
    return createResult(errors, warnings);
  }

  for (const [itemTypeKey, itemTypeValue] of Object.entries(itemTypesRaw)) {
    const itemTypePath = `#/itemTypes/${itemTypeKey}`;

    if (!isPlainObject(itemTypeValue)) {
      warnings.push({
        code: "item-type-not-object",
        severity: "warning",
        message: getString("validation-object", {
          args: { field: `itemTypes.${itemTypeKey}` },
        }),
        path: itemTypePath,
      });
      continue;
    }

    validateCreatorRows(
      itemTypeValue.creatorRows,
      itemTypeKey,
      itemTypePath,
      warnings,
    );

    const zoteroLayout = itemTypeValue.zoteroLayout;
    if (zoteroLayout !== undefined && typeof zoteroLayout !== "boolean") {
      // Counts as false, so the field list keeps deciding the layout.
      warnings.push({
        code: "item-type-zotero-layout-not-boolean",
        severity: "warning",
        message: getString("validation-invalid-value", {
          args: {
            value: String(zoteroLayout),
            field: `itemTypes.${itemTypeKey}.zoteroLayout`,
            allowed: "true, false",
          },
        }),
        path: `${itemTypePath}/zoteroLayout`,
      });
    } else if (
      zoteroLayout === true &&
      isPlainObject(itemTypeValue.creatorRows) &&
      itemTypeValue.creatorRows.position === "afterFields"
    ) {
      // Zotero's arrangement keeps the creator rows after the title.
      warnings.push({
        code: "item-type-zotero-layout-creator-rows-ignored",
        severity: "warning",
        message: getString("validation-zotero-layout-creator-rows", {
          args: { type: itemTypeKey },
        }),
        path: `${itemTypePath}/creatorRows/position`,
      });
    }

    const fieldsRaw = itemTypeValue.fields;
    if (fieldsRaw === undefined) {
      continue;
    }

    if (!Array.isArray(fieldsRaw)) {
      warnings.push({
        code: "fields-not-array",
        severity: "warning",
        message: getString("validation-array", {
          args: { field: `itemTypes.${itemTypeKey}.fields` },
        }),
        path: `${itemTypePath}/fields`,
      });
      continue;
    }

    const seenKeys = new Set<string>();

    for (let index = 0; index < fieldsRaw.length; index++) {
      const fieldValue = fieldsRaw[index];
      const fieldPath = `${itemTypePath}/fields/${index}`;

      if (!isPlainObject(fieldValue)) {
        warnings.push({
          code: "field-not-object",
          severity: "warning",
          message: getString("validation-field-object", { args: { index } }),
          path: fieldPath,
        });
        continue;
      }

      const key = normalizeText(fieldValue.key);
      if (!key) {
        warnings.push({
          code: "field-key-missing",
          severity: "warning",
          message: getString("validation-field-key", { args: { index } }),
          path: `${fieldPath}/key`,
        });
        continue;
      }

      const normalizedKey = key.toLocaleLowerCase();
      if (seenKeys.has(normalizedKey)) {
        errors.push({
          code: "duplicate-field-key",
          severity: "error",
          message: getString("validation-duplicate", {
            args: { key, type: itemTypeKey },
          }),
          path: `${fieldPath}/key`,
        });
        continue;
      }

      seenKeys.add(normalizedKey);
    }
  }

  return createResult(errors, warnings);
}

export function parseAndValidateProfileJSON(
  jsonText: string,
): ProfileParseResult {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    const validation = validateProfileObject(parsed);

    return {
      ok: validation.isValid,
      profile: isPlainObject(parsed) ? (parsed as LabelProfile) : null,
      validation,
    };
  } catch (error) {
    const parseIssue: ProfileValidationIssue = {
      code: "json-parse-error",
      severity: "error",
      message:
        error instanceof Error
          ? getString("validation-json", { args: { error: error.message } })
          : getString("validation-json-generic"),
      path: "#",
    };

    const validation = createResult([parseIssue], []);

    return {
      ok: false,
      profile: null,
      validation,
    };
  }
}
