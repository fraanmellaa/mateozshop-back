"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface ResetPointsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  username: string;
  currentPoints: number;
}

export default function ResetPointsModal({
  isOpen,
  onClose,
  onConfirm,
  username,
  currentPoints,
}: ResetPointsModalProps) {
  const [isLoading, setIsLoading] = useState(false);

  const handleConfirm = async () => {
    if (isLoading) return;
    setIsLoading(true);
    try {
      await onConfirm();
      onClose();
    } catch (error) {
      // El aviso lo muestra PageBody; el modal sigue abierto para reintentar.
      console.error("Error resetting points:", error);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={() => !isLoading && onClose()}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Reiniciar puntos</DialogTitle>
          <DialogDescription>
            ¿Dejar a 0 los puntos de{" "}
            <strong>{username}</strong>?
            <br />
            <br />
            <span className="text-sm text-muted-foreground">
              Puntos actuales: {currentPoints}
            </span>
            <br />
            <span className="text-sm text-red-500 font-medium">
              Esta acción no se puede deshacer.
            </span>
          </DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={isLoading}>
            Cancelar
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={isLoading}
            variant="destructive"
          >
            {isLoading ? "Reiniciando..." : "Sí, dejar a 0"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
