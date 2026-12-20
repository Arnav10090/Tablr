"use client";

import { useState } from "react";
import { SearchAutocomplete } from "./search-autocomplete";

export function HomeSearchForm() {
  const [city, setCity] = useState("nagpur");
  return (
    <form action="/search" className="home-search">
      <label>
        City
        <select
          name="city"
          value={city}
          onChange={(event) => setCity(event.target.value)}
        >
          <option value="nagpur">Nagpur</option>
          <option value="pune">Pune</option>
          <option value="mumbai">Mumbai</option>
        </select>
      </label>
      <SearchAutocomplete city={city} />
      <button className="primary-button">Search</button>
    </form>
  );
}
