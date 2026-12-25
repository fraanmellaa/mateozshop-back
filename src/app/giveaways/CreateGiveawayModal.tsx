"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fromDateTimeLocal } from "../utils/datetime";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";

interface CreateGiveawayModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export default function CreateGiveawayModal({
  isOpen,
  onClose,
  onSuccess,
}: CreateGiveawayModalProps) {
  const [formData, setFormData] = useState({
    title: "",
    image: "",
    cost: "",
    start_date: "",
    start_time: "",
    end_date: "",
    end_time: "",
    sendable: false,
    codes: [""],
    rules: "",
  });
  const [isLoading, setIsLoading] = useState(false);

  const addCodeField = () => {
    setFormData({ ...formData, codes: [...formData.codes, ""] });
  };

  const removeCodeField = (index: number) => {
    const newCodes = formData.codes.filter((_, i) => i !== index);
    setFormData({ ...formData, codes: newCodes });
  };

  const updateCode = (index: number, value: string) => {
    const newCodes = [...formData.codes];
    newCodes[index] = value;
    setFormData({ ...formData, codes: newCodes });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;

    // Convertir fechas y horas a timestamps Unix
    const start_at = fromDateTimeLocal(
      `${formData.start_date}T${formData.start_time}`
    );
    const end_at = fromDateTimeLocal(
      `${formData.end_date}T${formData.end_time}`
    );
    const cost = Number(formData.cost);
    const codes = formData.codes.filter((code) => code.trim() !== "");

    if (!formData.title.trim()) return void toast.error("Pon un título al sorteo");
    if (!Number.isInteger(cost) || cost < 1)
      return void toast.error("El coste tiene que ser un número entero de 1 o más");
    if (!Number.isFinite(start_at) || !Number.isFinite(end_at))
      return void toast.error("Revisa las fechas y horas de inicio y fin");
    if (end_at <= start_at)
      return void toast.error("El fin tiene que ser después del inicio");
    if (formData.sendable && codes.length === 0)
      return void toast.error("Si el sorteo es enviable, añade al menos un código");

    setIsLoading(true);
    try {
      const response = await fetch("/api/admin/giveaways", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: formData.title,
          image: formData.image,
          cost,
          start_at,
          end_at,
          sendable: formData.sendable,
          rules: formData.rules,
          codes: formData.sendable ? codes : [],
        }),
      });

      if (response.ok) {
        toast.success("Sorteo creado");
        onSuccess();
        setFormData({
          title: "",
          image: "",
          cost: "",
          start_date: "",
          start_time: "",
          end_date: "",
          end_time: "",
          sendable: false,
          codes: [""],
          rules: "",
        });
      } else {
        const error = await response.json().catch(() => ({}));
        toast.error(error.error || "Error al crear el sorteo");
      }
    } catch (error) {
      console.error("Error creating giveaway:", error);
      toast.error("Error al crear el sorteo");
    } finally {
      setIsLoading(false);
    }
  };

  const handleClose = () => {
    if (isLoading) return;
    setFormData({
      title: "",
      image: "",
      cost: "",
      start_date: "",
      start_time: "",
      end_date: "",
      end_time: "",
      sendable: false,
      codes: [""],
      rules: "",
    });
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Crear sorteo</DialogTitle>
          <DialogDescription>
            Las horas son las de tu ordenador.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="title" className="text-right">
              Título
            </Label>
            <Input
              id="title"
              value={formData.title}
              onChange={(e) =>
                setFormData({ ...formData, title: e.target.value })
              }
              className="col-span-3"
              required
            />
          </div>
          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="image" className="text-right">
              URL de la imagen
            </Label>
            <Input
              id="image"
              type="url"
              value={formData.image}
              onChange={(e) =>
                setFormData({ ...formData, image: e.target.value })
              }
              className="col-span-3"
              required
            />
          </div>
          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="cost" className="text-right">
              Coste (pts)
            </Label>
            <Input
              id="cost"
              type="number"
              min="1"
              value={formData.cost}
              onChange={(e) =>
                setFormData({ ...formData, cost: e.target.value })
              }
              className="col-span-3"
              required
            />
          </div>
          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="start_date" className="text-right">
              Fecha de inicio
            </Label>
            <Input
              id="start_date"
              type="date"
              value={formData.start_date}
              onChange={(e) =>
                setFormData({ ...formData, start_date: e.target.value })
              }
              className="col-span-3"
              required
            />
          </div>
          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="start_time" className="text-right">
              Hora de inicio
            </Label>
            <Input
              id="start_time"
              type="time"
              value={formData.start_time}
              onChange={(e) =>
                setFormData({ ...formData, start_time: e.target.value })
              }
              className="col-span-3"
              required
            />
          </div>
          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="end_date" className="text-right">
              Fecha de fin
            </Label>
            <Input
              id="end_date"
              type="date"
              value={formData.end_date}
              onChange={(e) =>
                setFormData({ ...formData, end_date: e.target.value })
              }
              className="col-span-3"
              required
            />
          </div>
          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="end_time" className="text-right">
              Hora de fin
            </Label>
            <Input
              id="end_time"
              type="time"
              value={formData.end_time}
              onChange={(e) =>
                setFormData({ ...formData, end_time: e.target.value })
              }
              className="col-span-3"
              required
            />
          </div>

          <div className="grid grid-cols-4 items-start gap-4">
            <Label htmlFor="rules" className="pt-2 text-right">
              Bases
            </Label>
            <div className="col-span-3">
              <Textarea
                id="rules"
                rows={5}
                maxLength={10000}
                value={formData.rules}
                onChange={(e) => setFormData({ ...formData, rules: e.target.value })}
                placeholder="Bases del sorteo: quién puede participar, premio, entrega..."
              />
              <p className="mt-1 text-xs text-muted-foreground">
                Se publican con el sorteo y en las bases legales. El hash del sorteo se genera al crearlo.
              </p>
            </div>
          </div>

          {/* Campo Sendable */}
          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="sendable" className="text-right">
              Enviable
            </Label>
            <div className="col-span-3 flex items-center space-x-2">
              <Checkbox
                id="sendable"
                checked={formData.sendable}
                onCheckedChange={(checked) =>
                  setFormData({
                    ...formData,
                    sendable: Boolean(checked),
                    codes: Boolean(checked) ? formData.codes : [""],
                  })
                }
              />
              <Label htmlFor="sendable" className="text-sm">
                Este sorteo requiere códigos para entregar
              </Label>
            </div>
          </div>

          {/* Códigos (solo si sendable es true) */}
          {formData.sendable && (
            <div className="space-y-2">
              <Label className="text-sm font-medium">Códigos del sorteo</Label>
              {formData.codes.map((code, index) => (
                <div key={index} className="flex items-center gap-2">
                  <Input
                    value={code}
                    onChange={(e) => updateCode(index, e.target.value)}
                    placeholder={`Código ${index + 1}`}
                    className="flex-1"
                  />
                  {formData.codes.length > 1 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => removeCodeField(index)}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addCodeField}
                className="w-full"
              >
                <Plus className="h-4 w-4 mr-2" />
                Añadir código
              </Button>
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={handleClose} disabled={isLoading}>
              Cancelar
            </Button>
            <Button type="submit" disabled={isLoading}>
              {isLoading ? "Creando..." : "Crear sorteo"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
