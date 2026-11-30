import { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { LOCATIONS, COUNTRIES, type Country } from '@shared/constants';

interface LocationSelectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (country: string, city: string) => void;
}

export function LocationSelectionModal({ isOpen, onClose, onSelect }: LocationSelectionModalProps) {
  const [selectedCountry, setSelectedCountry] = useState<string>('');
  const [selectedCity, setSelectedCity] = useState<string>('');

  const handleCountryChange = (country: string) => {
    setSelectedCountry(country);
    setSelectedCity(''); // Reset city when country changes
  };

  const handleConfirm = () => {
    if (selectedCountry && selectedCity) {
      onSelect(selectedCountry, selectedCity);
      onClose();
    }
  };

  const availableCities = selectedCountry
    ? LOCATIONS[selectedCountry as Country] || []
    : [];

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="bg-background sm:max-w-md">
        <DialogHeader className="space-y-2 text-left">
          <div className="font-mono text-[10.5px] uppercase tracking-eyebrow text-crema-text">
            —— step 02b ——
          </div>
          <DialogTitle className="font-display text-[28px] font-medium leading-tight text-foreground">
            Where do you sit?
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-6 py-4">
          <p className="text-[15px] leading-[1.45] text-muted-foreground">
            Select your country and city to connect with people nearby
          </p>

          {/* Country Selection */}
          <div className="space-y-2">
            <label className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
              Country
            </label>
            <Select value={selectedCountry} onValueChange={handleCountryChange}>
              <SelectTrigger className="w-full" data-testid="select-country">
                <SelectValue placeholder="Select a country" />
              </SelectTrigger>
              <SelectContent className="max-h-60">
                {COUNTRIES.map((country) => (
                  <SelectItem key={country} value={country} data-testid={`country-option-${country}`}>
                    {country}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* City Selection */}
          <div className="space-y-2">
            <label className="font-mono text-[10.5px] uppercase tracking-cap text-muted-foreground">
              City
            </label>
            <Select
              value={selectedCity}
              onValueChange={setSelectedCity}
              disabled={!selectedCountry}
            >
              <SelectTrigger className="w-full" data-testid="select-city">
                <SelectValue placeholder={selectedCountry ? "Select a city" : "Select country first"} />
              </SelectTrigger>
              <SelectContent className="max-h-60">
                {availableCities.map((city) => (
                  <SelectItem key={city} value={city} data-testid={`city-option-${city}`}>
                    {city}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Button
            onClick={handleConfirm}
            disabled={!selectedCountry || !selectedCity}
            className="w-full"
            data-testid="button-confirm-location"
          >
            Confirm location
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
