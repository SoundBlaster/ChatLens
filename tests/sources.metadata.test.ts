import { describe, expect, it } from "vitest";
import { emptyEntity, extractEntity } from "../src/sources/metadata.js";

describe("metadata extraction", () => {
  it("extracts a product from Open Graph", () => {
    const html = `
      <html><head><title>Fallback</title>
      <meta property="og:title" content="Bike &amp; Co">
      <meta property="og:image" content="https://cdn.example/bike.png">
      <meta property="product:price:amount" content="350">
      <meta property="product:price:currency" content="EUR">
      <meta property="product:condition" content="used">
      </head></html>`;
    const entity = extractEntity("product_v1", html);
    expect(entity).toMatchObject({
      title: "Bike & Co",
      price_amount: 350,
      currency: "EUR",
      condition: "used",
      image_url: "https://cdn.example/bike.png",
    });
  });

  it("extracts a product from JSON-LD", () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Product",
      name: "Laptop",
      image: "https://cdn.example/laptop.png",
      offers: { "@type": "Offer", price: "900", priceCurrency: "EUR" },
    })}</script>`;
    const entity = extractEntity("product_v1", html);
    expect(entity).toMatchObject({
      title: "Laptop",
      price_amount: 900,
      currency: "EUR",
      image_url: "https://cdn.example/laptop.png",
    });
  });

  it("extracts a vacancy from JSON-LD JobPosting", () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org",
      "@type": "JobPosting",
      title: "Backend",
      hiringOrganization: { "@type": "Organization", name: "Acme" },
      baseSalary: {
        "@type": "MonetaryAmount",
        currency: "USD",
        value: { "@type": "QuantitativeValue", minValue: 1000, maxValue: 2000 },
      },
      jobLocationType: "TELECOMMUTE",
      jobLocation: {
        "@type": "Place",
        address: { "@type": "PostalAddress", addressLocality: "Berlin", addressCountry: "DE" },
      },
      skills: ["TypeScript", "SQL"],
    })}</script>`;
    const entity = extractEntity("vacancy_v1", html);
    expect(entity).toMatchObject({
      title: "Backend",
      company: "Acme",
      salary_min: 1000,
      salary_max: 2000,
      currency: "USD",
      remote: true,
      location: "Berlin, DE",
      skills: ["TypeScript", "SQL"],
    });
  });

  it("decodes HTML entities in JSON-LD strings", () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org",
      "@type": "JobPosting",
      title: "Начинающий Повар-кассир &quot;Блохина&quot;",
      hiringOrganization: { "@type": "Organization", name: "A &amp; B" },
      skills: ["C# &amp; .NET"],
    })}</script>`;
    const entity = extractEntity("vacancy_v1", html);
    expect(entity).toMatchObject({
      title: 'Начинающий Повар-кассир "Блохина"',
      company: "A & B",
      skills: ["C# & .NET"],
    });
  });

  it("returns nulls for unknown values", () => {
    expect(extractEntity("product_v1", "<html></html>")).toEqual(emptyEntity("product_v1"));
    expect(extractEntity("vacancy_v1", "<html></html>")).toEqual(emptyEntity("vacancy_v1"));
  });
});
