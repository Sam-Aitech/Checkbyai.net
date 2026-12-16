import { describe, it, expect } from "vitest";
import { 
  areCompaniesFuzzyMatch, 
  type CompanyRecord
} from "../fuzzyMatcher";

describe("fuzzyMatcher", () => {
  describe("areCompaniesFuzzyMatch", () => {
    it("should match exact identical companies", () => {
      const prev: CompanyRecord = {
        organisationName: "Tech Corp Ltd",
        townCity: "London",
        route: "Skilled Worker",
        fingerprint: "some-hash-1"
      };
      
      // Different fingerprint, same other details
      const curr: CompanyRecord = {
        organisationName: "Tech Corp Ltd",
        townCity: "London",
        route: "Skilled Worker",
        fingerprint: "some-hash-2"
      };

      expect(areCompaniesFuzzyMatch(prev, curr)).toBe(true);
    });

    it("should match companies with minor name differences (LTD vs Limited)", () => {
      const prev: CompanyRecord = {
        organisationName: "Tech Corp LTD",
        townCity: "London",
        route: "Skilled Worker",
        fingerprint: "some-hash-1"
      };
      
      const curr: CompanyRecord = {
        organisationName: "Tech Corp Limited",
        townCity: "London",
        route: "Skilled Worker",
        fingerprint: "some-hash-2"
      };

      expect(areCompaniesFuzzyMatch(prev, curr)).toBe(true);
    });

    it("should not match companies with completely different names", () => {
      const prev: CompanyRecord = {
        organisationName: "Alpha Solutions",
        townCity: "London",
        route: "Skilled Worker",
        fingerprint: "some-hash-1"
      };
      
      const curr: CompanyRecord = {
        organisationName: "Beta Services",
        townCity: "London",
        route: "Skilled Worker",
        fingerprint: "some-hash-2"
      };

      expect(areCompaniesFuzzyMatch(prev, curr)).toBe(false);
    });
    
    it("should not match if route differs (when requireExactRoute is true)", () => {
      const prev: CompanyRecord = {
        organisationName: "Tech Corp Ltd",
        townCity: "London",
        route: "Skilled Worker",
        fingerprint: "some-hash-1"
      };
      
      const curr: CompanyRecord = {
        organisationName: "Tech Corp Ltd",
        townCity: "London",
        route: "Global Business Mobility",
        fingerprint: "some-hash-2"
      };

      expect(areCompaniesFuzzyMatch(prev, curr)).toBe(false);
    });
  });
});
