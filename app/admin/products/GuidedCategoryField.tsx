"use client";

import { useMemo, useState } from "react";
import styles from "../admin.module.css";

type CategoryOption = {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
};

function pathFor(
  categoryId: string,
  byId: Map<string, CategoryOption>
): string[] {
  const path: string[] = [];
  const visited = new Set<string>();
  let current = byId.get(categoryId);

  while (current) {
    if (visited.has(current.id)) return [];

    visited.add(current.id);
    path.unshift(current.id);

    if (!current.parentId) return path;

    current = byId.get(current.parentId);
  }

  return [];
}

export default function GuidedCategoryField({
  categories,
  defaultCategoryId = "",
}: {
  categories: CategoryOption[];
  defaultCategoryId?: string | null;
}) {
  const byId = useMemo(
    () => new Map(categories.map((category) => [
      category.id,
      category,
    ])),
    [categories]
  );

  const byParent = useMemo(() => {
    const map = new Map<string | null, CategoryOption[]>();

    for (const category of categories) {
      const siblings = map.get(category.parentId) || [];
      siblings.push(category);
      map.set(category.parentId, siblings);
    }

    for (const siblings of map.values()) {
      siblings.sort((a, b) =>
        a.name.localeCompare(b.name, "fr")
      );
    }

    return map;
  }, [categories]);

  const [path, setPath] = useState<string[]>(() =>
    pathFor(defaultCategoryId || "", byId)
  );

  const categoryId = path[path.length - 1] || "";

  const levels: CategoryOption[][] = [
    byParent.get(null) || [],
  ];

  for (let index = 0; index < path.length; index++) {
    const children = (byParent.get(path[index]) || [])
      .filter((category) =>
        !path.slice(0, index + 1).includes(category.id)
      );

    if (!children.length) break;

    levels.push(children);
  }

  function handleChange(level: number, nextId: string) {
    setPath((previous) => {
      const next = previous.slice(0, level);

      if (nextId) next.push(nextId);

      return next;
    });
  }

  const breadcrumb = path
    .map((id) => byId.get(id)?.name)
    .filter(Boolean)
    .join(" \u203A ");

  const hasMoreLevels = levels.length > path.length;

  return (
    <div className={styles.guidedCategoryBox}>
      <div className={styles.guidedCategoryIntro}>
        <strong>Classement guid&eacute;</strong>
        <span>
          Choisissez l&apos;univers, puis affinez le classement
          avec les sous-cat&eacute;gories disponibles.
        </span>
      </div>

      <input
        type="hidden"
        name="categoryId"
        value={categoryId}
      />

      <div className={styles.guidedCategoryGrid}>
        {levels.map((options, index) => {
          const parent = index > 0
            ? byId.get(path[index - 1])
            : undefined;

          return (
            <label key={index}>
              <span>
                {index + 1}.{" "}
                {index === 0
                  ? "Univers"
                  : index === 1
                    ? "Cat\u00e9gorie"
                    : index === 2 ? "Sous-cat\u00e9gorie" : `Sous-cat\u00e9gorie (niveau ${index + 1})`}
              </span>

              <select
                value={path[index] || ""}
                onChange={(event) =>
                  handleChange(index, event.target.value)
                }
              >
                <option value="">
                  {index === 0
                    ? "Choisir un univers\u2026"
                    : `Choisir dans ${parent?.name || "cette cat\u00e9gorie"}\u2026`}
                </option>

                {options.map((category) => (
                  <option
                    key={category.id}
                    value={category.id}
                  >
                    {category.name}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
      </div>

      {categoryId ? (
        <>
          <p
            className={styles.guidedCategorySuccess}
            aria-live="polite"
          >
            Classement : {breadcrumb}
          </p>

          {hasMoreLevels && (
            <p className={styles.guidedCategoryHint}>
              Vous pouvez affiner ce classement ou conserver
              la cat&eacute;gorie actuellement s&eacute;lectionn&eacute;e.
            </p>
          )}
        </>
      ) : (
        <p className={styles.guidedCategoryHint}>
          Aucune cat&eacute;gorie s&eacute;lectionn&eacute;e.
        </p>
      )}
    </div>
  );
}
