import { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { BANGLADESH_DISTRICTS } from '@shared/constants';
import { useTheme } from '@/contexts/ThemeContext';

interface DistrictSelectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (district: string) => void;
}

export function DistrictSelectionModal({ isOpen, onClose, onSelect }: DistrictSelectionModalProps) {
  const { theme } = useTheme();
  const isDarkMode = theme === "dark";
  const [selectedDistrict, setSelectedDistrict] = useState<string>('');

  const handleConfirm = () => {
    if (selectedDistrict) {
      onSelect(selectedDistrict);
      onClose();
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className={`sm:max-w-md ${isDarkMode ? 'bg-[#2d2520]/95 backdrop-blur-sm' : 'bg-white/95 backdrop-blur-sm'}`}>
        <DialogHeader>
          <DialogTitle className={`text-2xl text-center ${isDarkMode ? 'text-[#f5e6d3]' : 'text-[#2d2d2d]'}`}>
            Choose Your Location
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-6 py-4">
          <p className={`text-center ${isDarkMode ? 'text-[#d4c5b0]' : 'text-[#6b5d52]'}`}>
            Select your district to connect with people nearby
          </p>
          <Select value={selectedDistrict} onValueChange={setSelectedDistrict}>
            <SelectTrigger className="w-full" data-testid="select-district">
              <SelectValue placeholder="Select a district" />
            </SelectTrigger>
            <SelectContent className="max-h-60">
              {BANGLADESH_DISTRICTS.map((district) => (
                <SelectItem key={district} value={district} data-testid={`district-option-${district}`}>
                  {district}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button 
            onClick={handleConfirm} 
            disabled={!selectedDistrict}
            className="coffee-button w-full rounded-xl py-3"
            data-testid="button-confirm-district"
          >
            Confirm Location
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
