import { SearchAutocomplete } from "./search-autocomplete";
import { LocationPicker } from "./location-picker";
import { SearchFormShell } from "./search-form-shell";

const amenityOptions = [
  "Pure veg",
  "Alcohol served",
  "Outdoor seating",
  "Live music",
  "Family friendly",
  "Wheelchair accessible",
  "Pet friendly",
  "Parking",
  "Private dining",
];

export function SearchForm({
  city,
  params,
}: {
  city: string;
  params: URLSearchParams;
}) {
  return (
    <SearchFormShell className="filters-form">
      <input type="hidden" name="city" value={city} />
      <div className="search-row">
        <SearchAutocomplete city={city} initialValue={params.get("q") ?? ""} />
        <button className="primary-button">Search</button>
      </div>
      <div className="filter-row">
        <label>
          Date
          <input
            type="date"
            name="date"
            defaultValue={params.get("date") ?? ""}
          />
        </label>
        <label>
          Time
          <input
            type="time"
            name="time"
            defaultValue={params.get("time") ?? ""}
          />
        </label>
        <label>
          Guests
          <select
            name="partySize"
            defaultValue={params.get("partySize") ?? "2"}
          >
            {Array.from({ length: 20 }, (_, index) => (
              <option key={index + 1} value={index + 1}>
                {index + 1} {index === 0 ? "guest" : "guests"}
              </option>
            ))}
          </select>
        </label>
        <label>
          Cuisine
          <select name="cuisine" defaultValue={params.get("cuisine") ?? ""}>
            <option value="">All cuisines</option>
            {[
              "Indian",
              "Asian",
              "Italian",
              "Cafe",
              "Maharashtrian",
              "Mediterranean",
              "North Indian",
              "South Indian",
            ].map((cuisine) => (
              <option key={cuisine}>{cuisine}</option>
            ))}
          </select>
        </label>
        <label>
          Price
          <select name="price" defaultValue={params.get("price") ?? ""}>
            <option value="">Any price</option>
            <option value="budget">Under ₹1,200 for two</option>
            <option value="mid">₹1,200–₹2,500 for two</option>
            <option value="premium">₹2,500+ for two</option>
          </select>
        </label>
        <label>
          Rating
          <select name="rating" defaultValue={params.get("rating") ?? ""}>
            <option value="">Any rating</option>
            <option value="3">3+ stars</option>
            <option value="4">4+ stars</option>
            <option value="4.5">4.5+ stars</option>
          </select>
        </label>
        <LocationPicker
          city={city}
          initialLocality={params.get("locality") ?? ""}
          initialLat={params.get("lat") ?? ""}
          initialLon={params.get("lon") ?? ""}
        />
        <label>
          Distance
          <select
            name="distanceKm"
            defaultValue={params.get("distanceKm") ?? ""}
          >
            <option value="">Any distance</option>
            <option value="5">Within 5 km</option>
            <option value="10">Within 10 km</option>
            <option value="20">Within 20 km</option>
          </select>
        </label>
        <label>
          Sort
          <select name="sort" defaultValue={params.get("sort") ?? "relevance"}>
            <option value="relevance">Recommended</option>
            <option value="rating">Top rated</option>
            <option value="distance">Distance</option>
            <option value="price">Price</option>
            <option value="popularity">Popular</option>
            <option value="offer">Best offers</option>
          </select>
        </label>
      </div>
      <details className="amenity-filters">
        <summary>More filters</summary>
        <div className="amenity-options">
          {amenityOptions.map((name) => (
            <label key={name}>
              <input
                type="checkbox"
                name="amenity"
                value={name}
                defaultChecked={params.getAll("amenity").includes(name)}
              />
              {name}
            </label>
          ))}
          <label>
            <input
              type="checkbox"
              name="hasOffers"
              value="true"
              defaultChecked={params.get("hasOffers") === "true"}
            />
            Offers
          </label>
        </div>
      </details>
    </SearchFormShell>
  );
}
